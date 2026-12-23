# Troubleshooting

## Microsoft opens localhost

The desktop app has a local interface. After signing in on the Microsoft page, the browser can return to localhost. Go back to the app and check **Settings → Connections → Microsoft**. If the browser reports an error, keep its message for support and omit the sign-in URL.

## The speech connection drops during a meeting

Recording continues. The app keeps up to about a minute of audio in memory, reconnects by itself and continues from the last recognised words. A Windows notification tells you when the connection is lost and when it is back. If a gap remains, the protocol names it. Speaker numbers start again after a reconnection. No audio is saved to disk. If the service stays unreachable for ten minutes, the recording ends and the protocol covers the meeting up to that point.

## Recording stops at a time limit

Check **Settings → General → Maximum minutes**. The app warns you five minutes before the limit. `0` means no limit.

## No automatic start

Check the automatic-start setting and Microsoft connection. For a manual start, open Recorder. Closing the Recorder window does not end an active meeting.

## Only half the conversation appears

While someone speaks, check the two sources under **Check audio**. Verify that Teams uses the expected device and that system playback is enabled. Check the recognition language. A sparse protocol alone cannot distinguish silence, the wrong device and a language mismatch.

## Export is unavailable

Check whether the protocol is still being processed, whether local saving succeeded and whether the destination is enabled. Check its connection and account permissions. If a previous submission may have succeeded, inspect the destination first.

## The app window shows “Not Found”

Reopen the app from the notification area. If the local interface is missing after an update, repair or reinstall the same edition. For Managed installations the diagnostic log is under `%LOCALAPPDATA%\MeetingTranscriber\Managed\transcriber.log`.
