"""Local UI routes for meeting notes; derived notes are saved automatically."""
import asyncio
import json
import os
import uuid
from fastapi import Request
from fastapi.responses import JSONResponse
from engine import notes_i18n
from engine.notes_i18n import localize, t


def install(app):
    api = app.api

    @api.middleware("http")
    async def notes_boundary(request, call_next):
        # Second line of defence behind LocalAccess, for every state-changing route.
        if request.method == "POST":
            origin = request.headers.get("origin")
            expected = f"{request.url.scheme}://{request.url.netloc}"
            if origin and origin != expected:
                return JSONResponse({"ok": False, "error": t("api.errors.foreignOrigin")}, status_code=403)
        if not request.url.path.startswith(("/api/notes", "/api/settings")):
            return await call_next(request)
        if request.method == "POST":
            if not request.headers.get("content-type", "").startswith("application/json"):
                return JSONResponse({"ok": False, "error": t("api.errors.jsonRequired")}, status_code=415)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        return response

    async def body(request):
        raw = await request.body()
        if len(raw) > 1000000:
            raise ValueError(t("api.errors.inputTooLarge"))
        return json.loads(raw)

    @api.get("/api/notes")
    async def state():
        notes = app.NOTES
        notes.sweep()
        current = notes.current
        planner = notes.planner.load()
        waiting = planner.next if planner.next and not planner.next.passed else None
        prepared = {"title": waiting.preparation.project, "start": None} if waiting and waiting.preparation.project else None
        return {"ok": True, "enabled": notes.enabled, "options": notes.public_options(),
                "active": app.STATE.active, "autoStart": app.STATE.auto_start,
                "compact": app.STATE.notes_mini, "alwaysOnTop": app.STATE.notes_on_top,
                "preparedMeeting": prepared, "plans": planner.previews(),
                "choosePreparation": getattr(app.STATE, "choose_preparation", False),
                "choiceCanCancel": getattr(app.STATE, "choose_manual", False),
                "plannerError": planner.error, "plannerDamaged": planner.damaged, "starting": app.STATE.notes_starting,
                "directEntra": app.config.AI_MODE == "entra",
                "usageEnabled": bool(app.config.AI_MODE == "gateway" and app.config.USAGE_SERVICE_ENDPOINT), "error": localize(notes.error),
                "health": app.STATE.health, "autoStartSuppressed": app.STATE.autostart_suppressed,
                "capture": current.session.snapshot() if current else None,
                "currentId": current.id if current else None,
                "uiView": app.STATE.notes_view, "uiRequest": app.STATE.notes_view_request,
                "storagePath": str(notes.protocols.current),
                "reviews": [r.public() for r in reversed(list(notes.reviews.values()))]}

    @api.get("/api/notes/devices")
    async def devices():
        from engine.speech.capture import devices as enumerate_devices
        try:
            values = await asyncio.to_thread(enumerate_devices)
            return {"ok": True, "devices": [{"name": d["name"], "loopback": bool(d.get("isLoopbackDevice")),
                    "default": bool(d.get("isSystemDefault"))} for d in values]}
        except Exception:
            return {"ok": False, "error": t("api.errors.audioDevicesLoadFailed")}

    @api.post("/api/notes/audio-test/{action}")
    async def audio_test(action: str, request: Request):
        data = await body(request)
        token = data.get("token") if isinstance(data, dict) else None
        if not isinstance(token, str) or not 16 <= len(token) <= 64:
            return JSONResponse({"ok": False, "error": t("api.errors.invalidSettings")}, status_code=422)
        notes, state = app.NOTES, app.STATE
        preview = notes.audio_preview

        def allowed():
            return (state.notes_visible and not state.active and not state.notes_starting
                    and not notes.closed and not notes.current and not state.quitting)

        try:
            if action == "stop":
                await asyncio.to_thread(preview.stop, token)
                return {"ok": True}
            if not allowed():
                await asyncio.to_thread(preview.stop, token)
                return {"ok": True, "levels": None}
            if action == "start" and all(isinstance(data.get(k), str) for k in ("mic", "loopback")) and data.get("captureLoopback") in ("true", "false"):
                await asyncio.to_thread(preview.start, token, data, allowed)
                return {"ok": True, "started": True}
            if action == "levels":
                return {"ok": True, "levels": await asyncio.to_thread(preview.levels, token)}
        except Exception:
            return {"ok": False, "error": t("settings.errors.reselectDevices")}
        return JSONResponse({"ok": False, "error": t("api.errors.invalidSettings")}, status_code=422)

    def blocked():
        notes = app.NOTES
        return (app.STATE.notes_starting or notes.setup_busy or notes.closed
                or (notes.managed and not notes.ready))

    def invalid_plan():
        return JSONResponse({"ok": False, "error": t("api.errors.preparationChanged")}, status_code=409)

    def plan_error():
        return JSONResponse({"ok": False, "error": t("api.errors.preparationSave")}, status_code=500)

    async def invitation_preview(event, still_current, *, recorded=False):
        from engine.outlook_preparation import suggestions
        planner = app.NOTES.planner.load()
        session = planner.session
        try:
            options = {"recorded": True} if recorded else {}
            fields = await asyncio.to_thread(suggestions, event, **options)
        except PermissionError:
            return JSONResponse({"ok": False, "error": t("api.errors.calendarAccessCheck")}, status_code=403)
        except Exception:
            # A Graph error may contain invitation content or an event id.
            return JSONResponse({"ok": False, "error": t("api.errors.invitationUnavailable")}, status_code=502)
        if (blocked() or planner is not app.NOTES.planner.load() or planner.session != session
                or not still_current()):
            return invalid_plan()
        return {"ok": True, "fields": fields}

    @api.get("/api/notes/plans/calendar")
    @api.post("/api/notes/plans/calendar")
    async def calendar_options(request: Request):
        from engine import notes_planner
        if blocked():
            return invalid_plan()
        planner = app.NOTES.planner.load()
        session = planner.session
        try:
            events = await asyncio.to_thread(notes_planner.upcoming, interactive=request.method == "POST")
        except PermissionError:
            return {"ok": True, "accessNeeded": True, "events": []}
        except Exception:
            return {"ok": False, "error": t("calendar.notes.unavailable")}
        if blocked() or planner is not app.NOTES.planner.load() or planner.session != session:
            return invalid_plan()
        planner.candidates = events
        return {"ok": True, "session": session, "events": [
            {**event.model_dump(exclude={"people", "response", "source"}), "invited": len(event.people),
             "prepared": key in planner.items}
            for key, event in events.items()]}

    @api.post("/api/notes/plans/refresh")
    async def refresh_plans():
        if blocked():
            return invalid_plan()
        try:
            return {"ok": True, "changed": await app._refresh_preparations()}
        except PermissionError:
            return {"ok": True, "changed": False, "accessNeeded": True}
        except Exception:
            return {"ok": False, "error": t("calendar.notes.unavailable")}

    @api.post("/api/notes/plans/add")
    async def add_plans(request: Request):
        data = await body(request)
        planner = app.NOTES.planner.load()
        if (blocked() or not isinstance(data, dict) or data.get("session") != planner.session
                or not isinstance(data.get("ids"), list) or not all(isinstance(k, str) for k in data["ids"])):
            return invalid_plan()
        try:
            planner.add(data["ids"])
        except ValueError:
            return invalid_plan()
        except OSError:
            return plan_error()
        return {"ok": True}

    @api.get("/api/notes/plans/{key}")
    async def get_plan(key: str):
        notes = app.NOTES
        planner = notes.planner.load()
        if blocked():
            return invalid_plan()
        if key == "new":
            from engine.notes_planner import Preparation
            fields = Preparation().model_dump()
            event = None
            revision = planner.session
        elif key == "next":
            from engine.notes_planner import Preparation
            waiting = planner.next
            fields = (waiting.preparation if waiting else Preparation()).model_dump()
            event = None
            revision = waiting.revision if waiting else planner.session
        else:
            plan = planner.items.get(key)
            if not plan:
                return invalid_plan()
            fields = plan.preparation.model_dump()
            # Keep invitees out of history and calendar search. The detail card
            # uses the selected occurrence's existing local snapshot.
            event = plan.event.model_dump(exclude={"response", "source"}) | {"change": plan.change, "previousStart": plan.previous_start}
            revision = plan.revision
        return {"ok": True, "preparation": fields, "event": event, "revision": revision}

    @api.post("/api/notes/plans/{key}/{action}")
    async def update_plan(key: str, action: str, request: Request):
        from engine.notes_planner import LocalMeeting, Preparation, Plan, next_plan
        data = await body(request)
        notes, state = app.NOTES, app.STATE
        planner = notes.planner.load()
        plan = planner.next if key == "next" else planner.items.get(key)
        revision = plan.revision if plan else planner.session if key in ("new", "next") else None
        if (blocked() or not isinstance(data, dict) or not revision or revision != data.get("revision")
                or (key == "next" and (state.active or notes.current))):
            return invalid_plan()
        if action == "suggest":
            if not plan or plan.event.local or set(data) != {"revision"}:
                return invalid_plan()
            return await invitation_preview(plan.event, lambda: planner.items.get(key) is plan)
        if action == "start" and plan:
            if not notes.enabled or state.active or notes.current:
                return invalid_plan()
            await app._begin_meeting(manual=not state.meeting_detected, trigger="prepared meeting", plan=plan)
            return {"ok": bool(state.active), "error": localize(notes.error) if not state.active else ""}
        try:
            if action == "delete" and plan:
                planner.remove(plan.event.id)
                return {"ok": True}
            if action == "seen" and plan:
                planner.seen(plan.event.id)
                return {"ok": True}
            if action != "save":
                return invalid_plan()
            preparation = Preparation.model_validate(data["preparation"])
            if key == "next":
                updated = next_plan(preparation)
                planner.commit({**planner.items, updated.event.id: updated})
                revision = updated.revision
            elif key == "new" or plan:
                if key == "new" or plan.event.local:
                    local = LocalMeeting.model_validate(data["meeting"])
                    event = local.event(str(uuid.uuid4()) if key == "new" else key)
                else:
                    if "meeting" in data:
                        return invalid_plan()
                    event = plan.event
                updated = Plan(event=event, preparation=preparation)
                planner.commit({**planner.items, event.id: updated})
                return {"ok": True, "id": event.id, "revision": updated.revision}
            else:
                return invalid_plan()
            return {"ok": True, "revision": revision}
        except (ValueError, KeyError):
            return JSONResponse({"ok": False, "error": t("api.errors.invalidSettings")}, status_code=422)
        except OSError:
            return plan_error()

    @api.post("/api/notes/planner/acknowledge")
    async def acknowledge_planner():
        try:
            app.NOTES.planner.load().acknowledge()
        except OSError:
            return plan_error()
        return {"ok": True}

    @api.post("/api/notes/cancel-start")
    async def cancel_start():
        app.STATE.choose_preparation = app.STATE.choose_manual = False
        return {"ok": True}

    @api.post("/api/notes/{review_id}/use-preparation")
    async def use_preparation(review_id: str):
        review = app.NOTES.reviews.get(review_id)
        try:
            if review is None:
                raise ValueError
            app.NOTES.use_preparation(review)
        except ValueError:
            return invalid_plan()
        except OSError:
            return plan_error()
        return {"ok": True}

    @api.get("/api/notes/preparation/{identity}")
    async def meeting_preparation(identity: str):
        review = app.NOTES.reviews.get(identity)
        if not review or review.discarded:
            return JSONResponse({"ok": False}, status_code=404)
        context = review.meeting_context
        return {"ok": True, "context": {k: context.get(k, "") for k in ("project", "background", "agenda", "vocabulary")}}

    @api.post("/api/notes/ui-language")
    async def ui_language(request: Request):
        # App language only: allowed during a meeting, unlike device and access settings.
        notes = app.NOTES
        previous = notes_i18n.app_language()
        try:
            data = await body(request)
            notes.set_ui_language(data.get("language") if isinstance(data, dict) else None)
        except Exception:
            return {"ok": False, "error": t("api.errors.languageChangeFailed")}
        try:
            app._save_settings(strict=True)
        except Exception:
            # Unsaved, the choice would silently be lost at the next start.
            notes.set_ui_language(previous)
            return {"ok": False, "error": t("api.errors.languageNotSaved")}
        await app.broadcast()
        return {"ok": True}

    @api.post("/api/notes/configure")
    async def configure(request: Request):
        notes = app.NOTES
        try:
            if notes.managed and (not notes.setup_complete or notes.setup_busy):
                return {"ok": False, "error": t("api.errors.signInFirst")}
            if app.STATE.active or app.STATE.notes_starting:
                return {"ok": False, "error": t("settings.errors.changeAfterStop")}
            notes.configure(await body(request))
            if notes.enabled:
                app.STATE.live_on = False
                app._hide_window()
            app._save_settings()
            notes.save_credentials()
            await app.broadcast()
            return {"ok": True}
        except Exception:
            if notes.credential_error:
                return {"ok": False, "error": localize(notes.credential_error)}
            return {"ok": False, "error": t("api.errors.invalidSettingsManaged") if notes.managed else t("api.errors.invalidSettingsDirect")}

    @api.post("/api/notes/finish-setup")
    async def finish_setup(request: Request):
        notes = app.NOTES
        try:
            data = await body(request)
            if not isinstance(data, dict) or type(data.get("autoStart")) is not bool:
                raise ValueError()
        except Exception:
            return {"ok": False, "error": t("api.errors.invalidSettings")}
        # Check after reading the body; sign-in or capture may start while it arrives.
        if not notes.managed or not notes.setup_complete or notes.setup_busy:
            return {"ok": False, "error": t("api.errors.signInFirst")}
        if app.STATE.active or app.STATE.notes_starting:
            return {"ok": False, "error": t("api.errors.changeAfterMeeting")}
        previous = (notes.options.copy(), notes.enabled, notes.onboarding_complete, app.STATE.auto_start)
        try:
            auto_start = data.pop("autoStart")
            notes.configure(data)
            notes.onboarding_complete = True
            app.STATE.auto_start = auto_start
            app._save_settings(strict=True)
        except Exception:
            notes.options, notes.enabled, notes.onboarding_complete, app.STATE.auto_start = previous
            return {"ok": False, "error": t("api.errors.settingsSaveFailed")}
        notes.error = ""
        app.STATE.autostart_suppressed = False
        if notes.enabled:
            app.STATE.live_on = False
        app._show_notes_window("meeting", activate=True)
        await app.broadcast()
        return {"ok": True}

    @api.post("/api/notes/close")
    async def close():
        app._hide_notes_window()
        return {"ok": True}

    @api.get("/api/notes/account")
    async def microsoft_account():
        from engine.graph_auth import signed_in_username
        return {"username": await asyncio.to_thread(signed_in_username)}

    @api.post("/api/notes/account/{action}")
    async def manage_account(action: str):
        from engine.graph_auth import change_account
        if action not in ("switch", "sign-out"):
            return JSONResponse({"ok": False}, status_code=404)
        notes, state = app.NOTES, app.STATE
        if (state.active or state.notes_starting or notes.current or state.jobs or notes.jobs
                or any(review.busy for review in notes.reviews.values())
                or any(lock.locked() for lock in notes.onenote.locks.values())):
            return {"ok": False, "error": t("api.errors.accountBusy")}
        if notes.setup_busy:
            return {"ok": False, "error": t("api.errors.dasSignInRunning")}
        notes.setup_busy = True
        try:
            await asyncio.to_thread(change_account, action == "switch", notes.managed)
            state.onenote_notebooks_cache = None
            state.onenote_sections_cache.clear()
            state.onenote_choices = {"lastNotebookId": "", "sections": {}}
            for catalog in (notes.onenote.catalogs, notes.onenote.sections, notes.onenote.checked):
                catalog.clear()
            notes.planner.account_changed()
            state.choose_preparation = state.choose_manual = False
            app._reset_meeting_mapping()
            state.last_presence = None
            state.meeting_detected = False
            if notes.managed:
                notes.setup_complete = action == "switch"
                if not notes.setup_complete:
                    notes.onboarding_complete = False
            app._save_settings(strict=True)
            return {"ok": True}
        except Exception:
            return {"ok": False, "error": t("api.errors.accountChangeFailed")}
        finally:
            notes.setup_busy = False
            await app.broadcast()

    @api.post("/api/notes/check-access")
    async def check_managed_access():
        notes = app.NOTES
        if not notes.managed or not notes.ready:
            return {"ok": False, "error": t("api.errors.signInFirst")}
        if app.STATE.active or app.STATE.notes_starting:
            return {"ok": False, "error": t("api.errors.endMeetingFirst")}
        from engine.notes_cloud import check_access
        notes.setup_busy = True
        try:
            await asyncio.to_thread(check_access)
            return {"ok": True}
        except RuntimeError as exc:
            return {"ok": False, "error": str(exc)}
        except Exception:
            return {"ok": False, "error": t("api.errors.dasSignInFailed")}
        finally:
            notes.setup_busy = False

    @api.post("/api/notes/connect")
    async def connect():
        if not app.NOTES.managed:
            return {"ok": False, "error": t("api.errors.dasSignInUnavailable")}
        if app.STATE.active or app.STATE.notes_starting:
            return {"ok": False, "error": t("api.errors.endMeetingFirst")}
        if app.NOTES.setup_busy:
            return {"ok": False, "error": t("api.errors.dasSignInRunning")}
        app.NOTES.setup_busy = True
        app.NOTES.setup_complete = False
        app.NOTES.onboarding_complete = False
        try:
            from engine.graph_auth import get_token, change_account, needs_account_selection
            from engine.ai_auth import cloud_token
            from engine.notes_cloud import check_access
            if needs_account_selection():
                await asyncio.to_thread(change_account, True, True)
            else:
                token = await asyncio.to_thread(get_token, interactive=True)
                if not token:
                    raise RuntimeError(t("api.errors.microsoftSignInIncomplete"))
                await asyncio.to_thread(cloud_token, interactive=True)
                await asyncio.to_thread(check_access)
            app.NOTES.setup_complete = True
            app.NOTES.enabled = True
            app.NOTES.error = ""
            app.STATE.autostart_suppressed = False
            app._save_settings()
            await app._set_health("ok")
            return {"ok": True}
        except RuntimeError as exc:
            return {"ok": False, "error": str(exc)}
        except Exception:
            return {"ok": False, "error": t("api.errors.dasSignInFailed")}
        finally:
            app.NOTES.setup_busy = False
            app._save_settings()

    @api.post("/api/notes/credentials/remove")
    async def remove_credential(request: Request):
        try:
            if app.STATE.active or app.STATE.notes_starting: raise ValueError()
            app.NOTES.remove_credential((await body(request))["key"])
            return {"ok": True}
        except Exception:
            return {"ok": False, "error": t("api.errors.keyRemoveFailed")}

    @api.post("/api/notes/show")
    async def show():
        app._show_notes_window()
        return {"ok": True}

    @api.post("/api/notes/always-on-top")
    async def always_on_top(request: Request):
        try:
            data = await body(request)
            if not isinstance(data, dict) or type(data.get("alwaysOnTop")) is not bool:
                raise ValueError
        except ValueError:
            return JSONResponse({"ok": False, "error": t("api.errors.invalidSettings")}, status_code=422)
        try:
            await asyncio.to_thread(app._set_notes_on_top, data["alwaysOnTop"])
        except Exception:
            return JSONResponse({"ok": False, "error": t("api.errors.settingsSaveFailed")}, status_code=500)
        return {"ok": True, "alwaysOnTop": app.STATE.notes_on_top}

    @api.post("/api/notes/layout")
    async def layout(request: Request):
        previous = app.STATE.notes_mini
        try:
            data = await body(request)
            if type(data.get("compact")) is not bool:
                raise ValueError("Invalid compact state")
            app.STATE.notes_mini = data["compact"]
            app._save_settings()
            return {"ok": True, "compact": app.STATE.notes_mini}
        except Exception:
            app.STATE.notes_mini = previous
            return {"ok": False, "error": t("api.errors.windowResizeFailed")}

    @api.post("/api/notes/fit")
    async def fit(request: Request):
        try:
            data = await body(request)
            height = data.get("height")
            if type(height) is not int or not 0 < height <= 100000:
                raise ValueError("Invalid height")
            expanded = data.get("expanded")
            if "expanded" in data and type(expanded) is not bool:
                raise ValueError("Invalid expansion state")
            compact = data.get("compact")
            if "compact" in data and type(compact) is not bool:
                raise ValueError("Invalid compact state")
            if compact is not None:
                app._fit_notes_window(height, expanded=expanded, compact=compact)
            elif expanded is None:
                app._fit_notes_window(height)
            else:
                app._fit_notes_window(height, expanded=expanded)
            return {"ok": True}
        except Exception:
            return {"ok": False, "error": t("api.errors.windowResizeFailed")}

    folder_picker = asyncio.Lock()
    chosen_protocol = None

    def folder_for(key):
        if key == "PROTOCOL_DIR":
            return str(app.NOTES.protocols.current)
        if key in ("TRANSCRIPT_DIR", "AUDIO_DIR"):
            return getattr(app.config, key)
        raise ValueError("Invalid folder")

    @api.post("/api/notes/choose-folder")
    async def choose_folder(request: Request):
        from engine import notes_window
        nonlocal chosen_protocol

        data = await body(request)
        if not isinstance(data, dict) or data.get("key") not in ("TRANSCRIPT_DIR", "AUDIO_DIR", "PROTOCOL_DIR"):
            return JSONResponse({"ok": False, "error": t("api.errors.invalidSettings")}, status_code=422)
        state = app.STATE
        if state.active or state.notes_starting or app.NOTES.current:
            return JSONResponse({"ok": False, "error": t("api.errors.changeAfterMeeting")}, status_code=409)
        if folder_picker.locked() or not state.notes_visible or not state.notes_window or state.quitting:
            return JSONResponse({"ok": False, "error": t("api.errors.folderOpenFailed")}, status_code=409)
        async with folder_picker:
            try:
                # The picker only returns a draft. The usual Settings save applies it.
                directory = folder_for(data["key"])
                selected = await asyncio.to_thread(notes_window.choose_folder, state.notes_window, directory)
                if selected and data["key"] == "PROTOCOL_DIR":
                    chosen_protocol = (app.NOTES, state.notes_window, selected)
                return {"ok": True, "path": selected}
            except Exception:
                return {"ok": False, "error": t("api.errors.folderOpenFailed")}

    @api.post("/api/notes/protocol-folder")
    async def protocol_folder(request: Request):
        nonlocal chosen_protocol
        notes, state = app.NOTES, app.STATE
        data = await body(request)
        if (not isinstance(data, dict) or type(data.get("move")) is not bool
                or not chosen_protocol or chosen_protocol != (notes, state.notes_window, data.get("path"))
                or not state.notes_visible or state.quitting):
            return JSONResponse({"ok": False, "error": t("api.errors.invalidSettings")}, status_code=422)
        if (state.active or state.notes_starting or notes.current or notes.closed or folder_picker.locked()
                or any(r.busy or r.store_error or r.live_task for r in notes.reviews.values())):
            return JSONResponse({"ok": False, "error": t("api.errors.changeAfterMeeting")}, status_code=409)
        try:
            entries, kept = notes.protocols.change(data["path"], data["move"])
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            return JSONResponse({"ok": False, "error": t("api.errors.protocolFolderFailed")}, status_code=409)
        for identity, _, target, _ in entries:
            review = notes.reviews.get(identity)
            if review:
                review.document_path = str(target)
        chosen_protocol = None
        return {"ok": True, "moved": len(entries) - kept, "kept": kept}

    @api.post("/api/notes/open-folder")
    async def open_folder(request: Request):
        from pathlib import Path
        try:
            data = await body(request)
            directory = Path(folder_for(data.get("key", "PROTOCOL_DIR")))
            directory.mkdir(parents=True, exist_ok=True)
            os.startfile(str(directory))
            return {"ok": True}
        except (OSError, ValueError, AttributeError):
            return {"ok": False, "error": t("api.errors.folderOpenFailed")}

    @api.post("/api/notes/{review_id}/summarize")
    async def summarize(review_id: str, request: Request):
        notes = app.NOTES
        review = notes.reviews.get(review_id)
        if review is None:
            return {"ok": False, "error": t("api.errors.meetingGone")}
        try:
            await notes.summarize(review)
            await app.broadcast()
            return {"ok": not bool(review.error), "error": review.error}
        except Exception:
            return {"ok": False, "error": t("api.errors.rawAlreadyDiscarded")}

    @api.post("/api/notes/{review_id}/onenote/targets")
    async def onenote_targets(review_id: str, request: Request):
        try:
            data = await body(request)
            result = await app.NOTES.onenote.targets(app.NOTES.reviews[review_id], app._own_domains(),
                interactive=bool(data.get("connect")), sharepoint=bool(data.get("sharepoint")))
            return {"ok": True, **result}
        except ValueError as exc:
            return {"ok": False, "error": str(exc)}
        except Exception:
            return {"ok": False, "error": t("api.errors.oneNoteUnreachable")}

    @api.post("/api/notes/onenote/sections")
    async def onenote_sections(request: Request):
        try:
            data = await body(request)
            return {"ok": True, **await app.NOTES.onenote.load_sections(data["account"], data["book"])}
        except ValueError as exc:
            return {"ok": False, "error": str(exc)}
        except Exception:
            return {"ok": False, "error": t("api.errors.oneNoteSectionsFailed")}

    @api.post("/api/notes/{review_id}/onenote/select")
    async def onenote_select(review_id: str, request: Request):
        try:
            review = app.NOTES.reviews[review_id]
            app.NOTES.onenote.select(review, await body(request), app._own_domains())
            app.NOTES.onenote.schedule(review, app._own_domains())
            return {"ok": True}
        except ValueError as exc:
            return {"ok": False, "error": str(exc)}
        except Exception:
            return {"ok": False, "error": t("api.errors.storageSaveFailed")}

    @api.post("/api/notes/{review_id}/onenote/publish")
    async def onenote_publish(review_id: str, request: Request):
        try:
            data = await body(request)
            await app.NOTES.onenote.publish(app.NOTES.reviews[review_id], data.get("revision"))
            return {"ok": True}
        except ValueError as exc:
            return {"ok": False, "error": str(exc)}
        except Exception:
            return {"ok": False, "error": t("api.errors.oneNoteUnreachableDraftKept")}

    @api.post("/api/notes/{review_id}/onenote/tasks-sync")
    async def onenote_tasks_sync(review_id: str):
        try:
            await app.NOTES.onenote.sync_tasks(app.NOTES.reviews[review_id])
            return {"ok": True}
        except Exception:
            return {"ok": False, "error": t("api.errors.tasksCheckFailed")}

    @api.post("/api/notes/{review_id}/onenote/open")
    async def onenote_open(review_id: str):
        import webbrowser
        from engine.notes_onenote import web_url
        try:
            state = app.NOTES.reviews[review_id].onenote
            url = web_url(state.get("url") or state.get("target", {}).get("webUrl"))
            if not url: raise ValueError()
            await asyncio.to_thread(webbrowser.open, url)
            return {"ok": True}
        except Exception:
            return {"ok": False, "error": t("api.errors.oneNoteLinkUnavailable")}

    @api.post("/api/notes/{review_id}/people-refresh")
    async def people_refresh(review_id: str):
        from engine.notes_people import load_people
        from engine.notes_calls import refresh_people
        review = app.NOTES.reviews.get(review_id)
        if review is None: return {"ok": False, "error": t("api.errors.meetingUnavailable")}
        if not review.calendar_selected: await load_people(app.NOTES, review)
        await refresh_people(app.NOTES, review)
        return {"ok": True}

    @api.post("/api/notes/{review_id}/calendar-refresh")
    async def calendar_refresh(review_id: str, wholeRecording: bool = False):
        from engine.notes_people import load_people, recording_choices
        review = app.NOTES.reviews.get(review_id)
        if review is None: return {"ok": False, "error": t("api.errors.meetingUnavailable")}
        if wholeRecording:
            try:
                result, nearby = await recording_choices(review)
                return {"ok": True, "nearby": nearby, "accessNeeded": result.access_needed, "note": localize(result.note),
                        "candidates": [{k: localize(c.get(k, "")) for k in ("id", "title", "start", "end", "organizer", "response")}
                                       for c in result.candidates]}
            except Exception:
                return {"ok": False, "error": t("calendar.notes.unavailable")}
        await load_people(app.NOTES, review)
        return {"ok": True}

    @api.post("/api/notes/{review_id}/calendar-connect")
    async def calendar_connect(review_id: str, wholeRecording: bool = False):
        from engine.notes_people import SCOPES, load_people
        from engine.graph_auth import get_token_for_scopes
        review = app.NOTES.reviews.get(review_id)
        if review is None: return {"ok": False, "error": t("api.errors.meetingUnavailable")}
        try:
            token = await asyncio.to_thread(get_token_for_scopes, SCOPES, interactive=True)
            if not token: raise ValueError()
            token = None
            if wholeRecording:
                return await calendar_refresh(review_id, wholeRecording=True)
            await load_people(app.NOTES, review)
            return {"ok": not review.calendar_access_needed, "error": t("api.errors.calendarAccess") if review.calendar_access_needed else ""}
        except Exception:
            return {"ok": False, "error": t("api.errors.calendarAccessCheck")}

    @api.post("/api/notes/{review_id}/calendar-select")
    async def calendar_select(review_id: str, request: Request):
        from engine.notes_people import select_calendar
        try:
            payload = await body(request)
            review = app.NOTES.reviews[review_id]
            replace = payload.get("replace")
            if replace is not None and (not isinstance(replace, str) or replace != review.calendar_selected):
                raise ValueError(t("api.errors.changeConflict"))
            select_calendar(app.NOTES, review, payload["id"], replace=replace)
            return {"ok": True}
        except Exception:
            return {"ok": False, "error": t("api.errors.appointmentAssignFailed")}

    @api.post("/api/notes/{review_id}/people-connect")
    async def people_connect(review_id: str):
        from engine.notes_calls import SCOPES, schedule_people, refresh_people
        from engine.graph_auth import get_token_for_scopes
        notes = app.NOTES
        review = notes.reviews.get(review_id)
        if review is None or review.discarded:
            return {"ok": False, "error": t("api.errors.meetingGone")}
        try:
            token = await asyncio.to_thread(get_token_for_scopes, SCOPES, interactive=True)
            if not token: raise ValueError("No token")
            token = None
            await refresh_people(notes, review)
            if review.people_access_needed: raise ValueError("No Teams access")
            if not review.ended: schedule_people(notes, review)
            return {"ok": True}
        except Exception:
            return {"ok": False, "error": t("api.errors.teamsAccess")}

    @api.post("/api/notes/{review_id}/copy")
    async def copy(review_id: str):
        from engine.notes_window import copy_text
        from engine.notes_markdown import render
        review = app.NOTES.reviews.get(review_id)
        if review is None or review.draft is None:
            return {"ok": False, "error": t("api.errors.nothingToCopy")}
        try:
            await asyncio.to_thread(copy_text, app.STATE.notes_window, render(review))
            return {"ok": True}
        except Exception:
            return {"ok": False, "error": t("api.errors.clipboardUnavailable")}

    @api.post("/api/notes/{review_id}/rename")
    async def rename(review_id: str, request: Request):
        try:
            result = app.NOTES.rename(review_id, await body(request))
            await app.broadcast()
            return {"ok": True, **result}
        except ValueError:
            return {"ok": False, "error": t("api.errors.changeConflict")}

    @api.post("/api/notes/{review_id}/edit")
    async def edit(review_id: str, request: Request):
        try:
            return {"ok": True, **app.NOTES.patch(review_id, await body(request))}
        except Exception:
            return {"ok": False, "error": t("api.errors.changeNotApplied")}

    @api.post("/api/notes/{review_id}/save")
    async def save(review_id: str, request: Request):
        notes = app.NOTES
        try:
            result = notes.export(review_id, await body(request))
            return {"ok": True, **result}
        except Exception:
            return {"ok": False, "error": t("api.errors.changeConflict")}

    @api.post("/api/notes/{review_id}/preparation/suggest")
    async def suggest_preparation(review_id: str, request: Request):
        from engine.notes_planner import Event
        payload = await body(request)
        review = app.NOTES.reviews.get(review_id)

        def linked_event():
            if (not review or app.NOTES.reviews.get(review_id) is not review or not review.ended
                    or review.busy or review.live_task or review.discarded or not review.calendar_selected
                    or payload != {"calendarId": review.calendar_selected}):
                return None
            matches = [c for c in review.calendar_candidates if c["id"] == review.calendar_selected]
            if len(matches) != 1 or not matches[0].get("start") or not matches[0].get("end"):
                return None
            link = matches[0]
            return Event(id=link["id"], title=link.get("title", ""), start=link["start"], end=link["end"],
                         organizer=link.get("organizer", ""), people=[])

        if blocked() or not (event := linked_event()):
            return invalid_plan()
        return await invitation_preview(event, lambda: linked_event() == event, recorded=True)

    @api.post("/api/notes/{review_id}/preparation")
    async def save_preparation(review_id: str, request: Request):
        from engine.notes_preparation import MeetingContext
        payload = await body(request)
        allowed = {"project", "background", "agenda", "vocabulary"}
        review = app.NOTES.reviews.get(review_id)
        if not review or review.discarded or review.busy or review.live_task:
            return JSONResponse({"ok": False, "error": t("api.errors.changeAfterMeeting")}, status_code=409)
        if isinstance(payload, dict) and "calendarId" in payload:
            if not review.calendar_selected or payload.pop("calendarId") != review.calendar_selected:
                return invalid_plan()
        if not isinstance(payload, dict) or set(payload) != {"values", "previous"}:
            return JSONResponse({"ok": False, "error": t("api.errors.invalidSettings")}, status_code=422)
        values, previous = payload["values"], payload["previous"]
        if not isinstance(values, dict) or not isinstance(previous, dict) or set(values) - allowed or set(previous) != set(values):
            return JSONResponse({"ok": False, "error": t("api.errors.invalidSettings")}, status_code=422)
        old = review.meeting_context
        if any(old.get(key, "") != value and old.get(key, "") != values[key] for key, value in previous.items()):
            return JSONResponse({"ok": False, "error": t("api.errors.changeConflict")}, status_code=409)
        try:
            updated = MeetingContext.model_validate({**old, **values}).model_dump()
        except ValueError:
            return JSONResponse({"ok": False, "error": t("api.errors.invalidSettings")}, status_code=422)
        review.meeting_context = updated
        if not app.NOTES.persist(review):
            review.meeting_context = old
            return JSONResponse({"ok": False, "error": t("notes.errors.notSaved")}, status_code=500)
        return {"ok": True, "context": updated}

    @api.post("/api/notes/{review_id}/task-status")
    async def task_status(review_id: str, request: Request):
        payload = await body(request)
        review = app.NOTES.reviews.get(review_id)
        if not review or not review.ended or review.busy or not review.draft:
            return {"ok": False, "error": t("api.errors.finishFirst")}
        if not isinstance(payload, dict) or type(payload.get("completed")) != bool or not any(task["id"] == payload.get("id") for task in review.draft["tasks"]):
            return {"ok": False, "error": t("api.errors.invalidSettings")}
        old = review.completed_tasks.copy()
        (review.completed_tasks.add if payload["completed"] else review.completed_tasks.discard)(payload["id"])
        if not app.NOTES.persist(review):
            review.completed_tasks = old
            return {"ok": False, "error": t("notes.errors.notSaved")}
        return {"ok": True}

    @api.post("/api/notes/{review_id}/delete")
    async def delete_meeting(review_id: str, request: Request):
        payload = await body(request)
        review = app.NOTES.reviews.get(review_id)
        if not review or not isinstance(payload, dict) or payload.get("expectedRevision") != review.revision or payload.get("expectedTitle") != review.title:
            return JSONResponse({"ok": False, "error": t("api.errors.changeConflict")}, status_code=409)
        try:
            app.NOTES.delete_local(review_id)
        except (ValueError, OSError) as exc:
            return {"ok": False, "error": str(exc) if isinstance(exc, ValueError) else t("api.errors.deleteFailed")}
        await app.broadcast()
        return {"ok": True}

    @api.post("/api/notes/{review_id}/discard")
    async def discard(review_id: str):
        notes = app.NOTES
        try:
            notes.discard(review_id)
            await app.broadcast()
            return {"ok": True}
        except ValueError:
            return {"ok": False, "error": t("api.errors.finishFirst")}
