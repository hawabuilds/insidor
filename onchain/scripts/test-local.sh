#!/bin/sh
# Runs the program's tests on a fresh local validator with the built program loaded at its id.
set -e
cd "$(dirname "$0")/.."
ID=$(solana-keygen pubkey target/deploy/insidor_pot-keypair.json)
solana-test-validator --reset --quiet --ledger test-ledger --bpf-program "$ID" target/deploy/insidor_pot.so >/dev/null 2>&1 &
V=$!
trap 'kill $V 2>/dev/null' EXIT
for i in $(seq 1 60); do solana -u http://127.0.0.1:8899 cluster-version >/dev/null 2>&1 && break; sleep 1; done
PROGRAM_ID=$ID node --test tests/pot.test.ts
