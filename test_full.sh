#!/usr/bin/env bash

# Load nvm
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"

nvm use 22.22.2
npm remove -g ai-office
npm run build
npm install -g .

# Check for --clean flag and if exists clear out the ~/.ai-office directory
for arg in "$@"; do
  if [ "$arg" == "--clean" ]; then
    echo "Cleaning ~/.ai-office directory..."
    rm -rf "$HOME/.ai-office/*"
    break
  fi
done

tmpDir=$(mktemp -d)
echo "$tmpDir"
pushd "$tmpDir" || exit

# test script
ai-office status
ai-office start
sleep 5
ai-office status
ai-office inbox
ai-office project create --name "testProject" "Create a 500 word short essay on the current status of AI agentic software development in Java specifically"
sleep 5
ai-office project list
ai-office project show
ai-office inbox
# ai-office approve  # Uncomment this when daemon analysis is stable
# ai-office status
# sleep 5
# ai-office stop
# popd || exit
