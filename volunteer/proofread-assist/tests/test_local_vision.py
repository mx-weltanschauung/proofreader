import json
import os
import subprocess

import pytest

from proofread_assist.analysis import candidates
from proofread_assist.cli import main


TEXT = "📖 Это ошипка."
ROW = dict(old="ошипка", new="ошибка", reason="Сверено со сканом")


@pytest.fixture
def local(serve, monkeypatch, tmp_path):
    monkeypatch.setenv("PROOFREAD_ASSIST_HOME", str(tmp_path))
    monkeypatch.setenv("OPENAI_API_KEY", "cloud-key")
    pages, uploads, calls, replies = [], [], [], []
    scans = {"/scan": (200, b"scan")}

    def site(method, path, headers, body):
        if path in scans:
            assert "Authorization" not in headers
            return scans[path]
        assert headers["Authorization"] == "Bearer worker"
        if method == "GET":
            after = int(path.split("after=")[1])
            if after == len(pages):
                return 204, None
            return 200, pages[after]
        assert method == "PUT"
        index = int(path.split("/")[-2]) - 10
        assert body["base_sha256"] == pages[index]["base_sha256"]
        uploads.append(body)
        pages[index]["analysis_status"] = "failed" if "analysis_error" in body else "analyzed"
        return 204, None

    def model(method, path, headers, body):
        assert method == "POST" and path == "/v1/chat/completions"
        assert "Authorization" not in headers
        assert "cloud-key" not in str(body) and "worker" not in str(body)
        calls.append(body)
        reply = replies.pop(0)
        if isinstance(reply, tuple):
            return reply
        content = reply if isinstance(reply, str) else json.dumps(reply)
        return 200, {"choices": [{"message": {"content": content}}]}

    url = serve(site)
    (tmp_path / "7.json").write_text(json.dumps({"site": url, "token": "worker"}))
    model_url = serve(model) + "/v1"
    pages.append(dict(page_id=10, page_number=1, analysis_status="pending",
                      base_markdown=TEXT, base_sha256="hash", scan_url=url + "/scan"))

    def run(*extra, connection=("--model-url", model_url, "--model", "local")):
        args = ["run", "7", "--profile", "local-vision", *connection, *extra]
        binary = os.getenv("PROOFREAD_ASSIST_BINARY")
        if binary:
            return subprocess.run([binary, *args], timeout=60).returncode
        return main(args)

    return run, pages, scans, replies, calls, uploads


def test_local_vision_one_scan_per_page(local):
    run, pages, scans, replies, calls, uploads = local
    pages.append(dict(pages[0], page_id=11, page_number=2, base_markdown="Без ошибок.",
                      scan_url=pages[0]["scan_url"] + "2", base_sha256="other"))
    scans["/scan2"] = (200, b"next")
    row = dict(ROW, start_rune=5, end_rune=11, scan_bbox=[0.1, 0.2, 0.3, 0.4])
    replies.extend([[row], []])
    assert run() == 0
    assert len(calls) == 2
    for call, page, encoded in zip(calls, pages, ("c2Nhbg==", "bmV4dA==")):
        assert call["model"] == "local"
        system, user = call["messages"]
        assert system["role"] == "system"
        assert "start_rune" not in system["content"] and "end_rune" not in system["content"]
        assert user["content"] == [
            {"type": "text", "text": page["base_markdown"]},
            {"type": "image_url", "image_url": {"url": "data:image/png;base64," + encoded}},
        ]
    expected = candidates(TEXT, [dict(row, start_rune=6, end_rune=12)])
    assert uploads == [dict(base_sha256="hash", findings=expected),
                       dict(base_sha256="other", findings=[])]


def test_mixed_response(local, capfd):
    run, pages, _, replies, calls, uploads = local
    text = TEXT + " мир мир ааа е\u0308"
    pages[0]["base_markdown"] = text
    replies.append([None, ROW, dict(ROW, old=""), dict(ROW, old="ё"),
                    dict(ROW, old="мир"), dict(ROW, old="аа"), dict(ROW, old="нет"),
                    dict(ROW, reason=" "), dict(ROW, old="мир ааа", new="мир аа")])
    assert run("--vision", "--batch-size", "1") == 0
    assert len(calls) == 1
    assert [f["old"] for f in uploads[0]["findings"]] == ["ошипка", "мир ааа"]
    errors = capfd.readouterr().err
    assert "Полоса 1" in errors and "не найден" in errors and "несколько раз" in errors


@pytest.mark.parametrize("bad, detail", [
    ("[", "JSON"),
    ((200, {"choices": []}), "формат"),
    ({}, "массив"),
    ([dict(ROW, old="нет")], "все находки"),
    ([dict(ROW, new=ROW["old"])], "все находки"),
])
def test_bad_answer_retried_once_then_failed(local, bad, detail):
    run, _, _, replies, calls, uploads = local
    replies.extend([bad, bad])
    assert run() == 1
    assert len(calls) == 2 and len(uploads) == 1
    assert detail in uploads[0]["analysis_error"]
    assert "findings" not in uploads[0]


def test_retry_succeeds(local):
    run, _, _, replies, calls, uploads = local
    replies.extend(["[", [ROW]])
    assert run() == 0
    assert len(calls) == 2 and len(uploads) == 1
    assert uploads[0]["findings"][0]["start_rune"] == 6


def test_http_error_is_not_retried(local):
    run, _, _, replies, calls, uploads = local
    replies.append((429, {}))
    assert run() == 1
    assert len(calls) == 1 and "429" in uploads[0]["analysis_error"]


@pytest.mark.parametrize("scan", [None, (404, None), (200, b""), (200, {"error": "no image"})])
def test_scan_failure_and_resume(local, scan):
    run, pages, scans, replies, calls, uploads = local
    pages.append(dict(page_id=11, page_number=2, skip_reason="Скан недоступен"))
    url = pages[0]["scan_url"]
    if scan is None:
        del pages[0]["scan_url"]
    else:
        scans["/scan"] = scan
    assert run() == 1
    assert not calls and len(uploads) == 1
    assert "скан" in uploads[0]["analysis_error"] and "findings" not in uploads[0]
    pages[0]["scan_url"] = url
    scans["/scan"] = (200, b"scan")
    replies.append([])
    assert run() == 0
    assert run() == 0
    assert len(calls) == 1 and len(uploads) == 2
    assert uploads[1]["findings"] == []


@pytest.mark.parametrize("options", [
    ["--batch-size", "2"], ["--claude"], ["--codex"], ["--claude-api"],
])
def test_incompatible_options(local, options):
    run, _, _, _, calls, uploads = local
    assert run(*options) == 1
    assert not calls and not uploads


@pytest.mark.parametrize("connection", [[], ["--model", "local"], ["--model-url", "http://localhost/v1"]])
def test_profile_requires_explicit_connection(local, tmp_path, connection):
    run, _, _, _, calls, uploads = local
    settings = {"model": "saved", "model_url": "http://localhost/v1"}
    (tmp_path / "model.json").write_text(json.dumps(settings))
    assert run(connection=connection) == 1
    assert not calls and not uploads
