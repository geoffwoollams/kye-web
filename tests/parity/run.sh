#!/bin/bash
# Proves that the rules are those of Kye for Unity: the same input goes through its C# scripts, unchanged, and through
# src/engine, and the whole state is compared after every step.
# Usage: tests/parity/run.sh KYE_UNITY_FOLDER [RUNS_PER_LEVEL] [RANDOM_BOARDS] [STEPS] [SEED]
# Needs the .NET 10 SDK, and Node or Docker.
set -euo pipefail
cd "$(dirname "$0")"
kye=$(realpath "$1") per=${2:-2} boards=${3:-3000} steps=${4:-2000} seed=${5:-1}
export KYE_TMP=${KYE_TMP:-$(mktemp -d)}
work=$KYE_TMP
mkdir -p "$work/build" "$work/scaled"
cp Unity.cs Program.cs parity.csproj "$work/build/"

# The game counts its time in steps of 1/60 second. For that clock the C# times are multiplied by 60: the ones of the
# prefabs when they are read, and these constants in a copy of the scripts.
cp "$kye"/Assets/Scripts/*.cs "$work/scaled/"
scale() { grep -qF -- "$2" "$work/scaled/$1" || { echo "$1 no longer has: $2" >&2; exit 1; }; perl -pi -e "s/\\Q$2\\E/$3/g" "$work/scaled/$1"; }
scale GameController.cs '_movementDelayInitial = 0.4f' '_movementDelayInitial = 24f'
scale GameController.cs '_movementDelay = 0.05f' '_movementDelay = 3f'
scale Blackhole.cs 'Time.time + 0.5f' 'Time.time + 30f'
scale Timer.cs 'Time.time + 2.5f' 'Time.time + 150f'
scale Sploder.cs 'Time.time + 0.1f' 'Time.time + 6f'

build() { dotnet build "$work/build/parity.csproj" -c Release -v q --nologo -p:Kye="$kye" "${@:2}" -o "$work/$1" >"$work/$1.log" || { cat "$work/$1.log"; exit 1; }; rm -rf "$work/build/obj"; }
build plain
build steps -p:Scripts="$work/scaled"

compare() {
  local clock=$1 dir=$work/$1 program=$work/plain/parity by=1
  [ $clock = steps ] && program=$work/steps/parity by=60
  ../node.sh run.mjs make "$dir" $clock "$per" "$boards" "$steps" "$seed"
  "$program" "$kye" "$dir/extra.txt" "$dir/inputs.bin" "$dir/unity.bin" $by
  ../node.sh run.mjs check "$dir"
}
pids=()
for clock in seconds uneven steps; do compare $clock >"$work/$clock.txt" 2>&1 & pids+=($!); done
result=0
for pid in "${pids[@]}"; do wait $pid || result=1; done
cat "$work"/{seconds,uneven,steps}.txt
[ $result = 0 ] && echo "PASS" || echo "FAIL (files in $work)"
exit $result
