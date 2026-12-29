package main

import (
	"context"
	"fmt"
	"log"
	"os"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joho/godotenv"

	"proofreader/internal/config"
	"proofreader/internal/repository"
)

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	notes, err := readReleaseNotes(os.Stdin)
	if err != nil {
		return err
	}
	if err := godotenv.Load(); err != nil && !os.IsNotExist(err) {
		return err
	}
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, cfg.Database.DSN())
	if err != nil {
		return err
	}
	defer pool.Close()

	inserted, err := repository.NewReleaseNoteRepository(pool).Import(ctx, notes)
	if err != nil {
		return err
	}
	fmt.Printf("Импортировано: %d. Уже в базе: %d.\n", inserted, len(notes)-inserted)
	return nil
}
