# fake-cups

POSIX `sh` shims for `lp`, `lpstat`, `lpoptions`, `lpinfo`, `lpadmin`, `cancel`, `cupsenable`, `cupsaccept` that
emulate a CUPS server with one **USB Pantum BP2310** queue (`Pantum_BP2310`, `usb://Pantum/BP2310%20Series?serial=TEST123`).
Tests put this directory first on `PATH` and set `FAKE_CUPS_DIR` to a temp dir.

State files in `$FAKE_CUPS_DIR`:
- `spool/<id>.pdf`, `spool/<id>.options` — every `lp` submission (document + copies/title/-o options)
- `jobs/<id>` (not completed) / `completed/<id>`; `hold` → new jobs stay not-completed
- `alerts` (e.g. `media-empty-error`) + `message` → queue shown as disabled with those printer-state-reasons
- `rejecting` → queue not accepting; `lp-fail` → lp fails with that stderr; `lpadmin-denied` → lpadmin fails
- `lpadmin.log`, `canceled`

Try it by hand: `FAKE_CUPS_DIR=/tmp/fc PATH=$PWD:$PATH lpoptions -p Pantum_BP2310 -l`
