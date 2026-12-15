package api

import (
	"context"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"

	"proofreader/internal/models"
	"proofreader/internal/repository"
)

type electronicTextError struct{ error }

func (h *ElectronicHandler) Publish(w http.ResponseWriter, r *http.Request) {
	actorID := electronicActor(w, r)
	if actorID == 0 {
		return
	}
	var in struct {
		Revision            int64 `json:"revision"`
		CompositionRevision int64 `json:"composition_revision"`
	}
	if !readElectronicInput(w, r, &in, 4096) {
		return
	}
	if in.Revision < 1 || in.CompositionRevision < 1 {
		writeError(w, http.StatusBadRequest, "Укажите ревизии черновика и карточки")
		return
	}
	result, err := h.store.PublishElectronicDraft(r.Context(), publicationID(r, "draftId"), actorID,
		in.Revision, in.CompositionRevision, h.publishTx)
	if err != nil {
		var invalid electronicTextError
		if errors.As(err, &invalid) {
			writeError(w, http.StatusBadRequest, invalid.Error())
			return
		}
		electronicError(w, err)
		return
	}
	writeJSONStatus(w, http.StatusOK, result)
}

// publishTx may also be called by another release path. Its caller owns
// commit, provenance and replay recording. PageIDs follow input order.
func (h *ElectronicHandler) publishTx(ctx context.Context, tx pgx.Tx, actorID int64, in models.PublishEditionInput) (models.ElectronicPublication, error) {
	draft := models.ElectronicDraft{PublishEditionInput: in}
	if err := validateElectronicDraft(&draft); err != nil {
		return models.ElectronicPublication{}, electronicTextError{err}
	}
	in = draft.PublishEditionInput
	result, err := repository.CreateElectronicWorkTx(ctx, tx, actorID, in)
	if err != nil {
		return result, err
	}
	editor := repository.NewPageEditTx(tx)
	result.PageIDs = make([]int64, 0, len(in.Sections))
	for i, section := range in.Sections {
		page, err := repository.CreateElectronicSectionTx(ctx, tx, result, i+1, section.Title)
		if err != nil {
			return result, err
		}
		// New uncommitted pages cannot have anchors.
		if err := applyPageEditWithSave(ctx, editor.Save, editor, nil, nil, page,
			section.Markdown, models.PageStatusNotProofread, actorID, "Выпуск электронного издания"); err != nil {
			return result, err
		}
		result.PageIDs = append(result.PageIDs, page.ID)
	}
	err = repository.LinkElectronicPublicationTx(ctx, tx, actorID, in, result)
	return result, err
}
