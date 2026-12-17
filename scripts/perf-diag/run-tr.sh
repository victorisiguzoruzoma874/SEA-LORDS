#!/bin/bash
# usage: run-tr.sh TAG   (current working tree, client on :5173)
S=/tmp/claude-1000/s/473430269725/scratchpad; cd $S/perf
export LD_LIBRARY_PATH=$S/libs/root/usr/lib/x86_64-linux-gnu SETTLE0=100
tag=$1; rm -rf /tmp/ptr-$tag; rm -f scn-$tag.json tick-$tag.json
(cd /workspaces/SEA-LORDS && ROOT=/workspaces/SEA-LORDS PORT=8797 SCN_FILE=$S/perf/scn-$tag.json TICK_OUT=$S/perf/tick-$tag.json AHOY_DATA_DIR=/tmp/ptr-$tag node --import tsx $S/perf/fixture.mts > $S/perf/fix-$tag.log 2>&1 &)
sleep 12
node diag.mjs http://localhost:5173 8797 $S/perf/scn-$tag.json $S/perf/tick-$tag.json $S/perf/res-$tag.json stationary_short bf_transition > log-$tag.txt 2>&1
pkill -f fixture.mts; echo done > done-$tag.txt
