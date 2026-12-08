import importlib.util
from pathlib import Path


def module():
    spec = importlib.util.spec_from_file_location("notes_regression_eval", Path(__file__).parent / "manual" / "notes_regression_eval.py")
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def test_quality_checks_detect_invented_fields_and_unstable_ids():
    evaluate = module()
    task = {"id": "first", "title": "Plan", "owner": "Invented", "due": "Tomorrow", "recipient": "invented@example.org"}
    result = evaluate.checks({"count": 1, "owner": "Robin"}, [{"tasks": [task]}, {"tasks": [task | {"id": "second"}]}])
    assert result["expected_task_count"] is True
    assert result["no_invented_owner"] is False
    assert result["no_invented_deadline_or_recipient"] is False
    assert result["no_email_addresses"] is False
    assert result["stable_task_id"] is False


def test_eval_runs_without_network_and_keeps_human_review_explicit():
    evaluate = module()
    seen = []
    def fake(text, provider, language):
        seen.append((text, language))
        return {"summary": "Synthetic", "decisions": "", "openQuestions": "", "tasks": []}
    result = evaluate.evaluate({"key": "never-report-this"}, generate=fake, baseline=fake)
    assert result["requests"] == len(seen) == 18
    assert {lang for _, lang in seen} == {"de", "en"}
    assert result["status"] == "human_review_required"
    assert result["automaticChecksPassed"] is False
    assert "never-report-this" not in str(result)
