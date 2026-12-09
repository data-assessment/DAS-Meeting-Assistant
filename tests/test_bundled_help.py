from fastapi.testclient import TestClient

from app import api


def test_searchable_help_matches_both_localized_article_routes():
    client = TestClient(api)
    catalogs = {}
    for language in ("de", "en"):
        params = {"lang": language}
        index = client.get("/api/docs", params={**params, "include_content": True}).json()
        assert index["ok"]
        rows = index["docs"]
        catalogs[language] = {row["id"]: row for row in rows}
        assert len(rows) == len(catalogs[language])
        for row in rows:
            page = client.get(f"/api/docs/{row['id']}", params=params).json()
            assert page["ok"] and page["content"] == row["content"]
            assert page["content"].startswith("# " + row["title"] + "\n")
    assert catalogs["de"].keys() == catalogs["en"].keys()
    assert {"audio", "crm", "jira", "privacy", "recordings"} <= catalogs["en"].keys()
    assert catalogs["de"]["privacy"]["content"] != catalogs["en"]["privacy"]["content"]
    legacy = client.get("/api/docs").json()["docs"]
    assert legacy[0]["title"] == catalogs["en"][legacy[0]["id"]]["title"]
    assert all("content" not in row for row in legacy)
    assert not client.get("/api/docs/unknown", params={"lang": "de"}).json()["ok"]
