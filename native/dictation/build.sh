#!/bin/bash
set -eu
cd "$(dirname "$0")/../.."
mkdir -p build
xcrun swiftc -parse-as-library -O -target "$(uname -m)-apple-macosx26.0" \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist \
  -Xlinker native/dictation/Info.plist native/dictation/Dictation.swift -o build/dictation
