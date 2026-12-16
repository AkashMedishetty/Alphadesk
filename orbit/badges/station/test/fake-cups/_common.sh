# Shared state for the fake CUPS shims. FAKE_CUPS_DIR must point at a writable directory.
: "${FAKE_CUPS_DIR:?FAKE_CUPS_DIR is not set}"
Q=Pantum_BP2310
URI='usb://Pantum/BP2310%20Series?serial=TEST123'
DEVICE_ID='MFG:Pantum;CMD:GDI,PJL;MDL:BP2310 Series;CLS:PRINTER;DES:Pantum BP2310 Series;'
mkdir -p "$FAKE_CUPS_DIR/spool" "$FAKE_CUPS_DIR/jobs" "$FAKE_CUPS_DIR/completed"
