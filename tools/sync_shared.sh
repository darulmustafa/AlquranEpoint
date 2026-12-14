#!/bin/sh
# Copy the recitation engines from the main app into the platform.
#
# The tracker and the madd engine are the SAME files in both places — the user
# explicitly asked to keep the microphone system working, so they must not fork.
# Edit them in js/ (the original location), then run this script.
set -e
cd "$(dirname "$0")/.."
cp js/tracker.js            quran/js/tracker.js
cp js/madd.js               quran/js/madd.js
mkdir -p quran/js/madd/model
cp js/madd/features.js      quran/js/madd/features.js
cp js/madd/runtime.js       quran/js/madd/runtime.js
cp js/madd/model/madd_meta.json    quran/js/madd/model/madd_meta.json
cp js/madd/model/madd_weights.json quran/js/madd/model/madd_weights.json
sha1sum js/tracker.js js/madd.js js/madd/features.js quran/js/tracker.js quran/js/madd.js quran/js/madd/features.js
