#!/bin/bash
# Run on an isolated simulator. Set OUT to keep the result bundle and screenshots.
exec "$(dirname "$0")/../run-mock-test.sh" cloud-email-mock
