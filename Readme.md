cloud start up
cd "/d/Desktop/Kims Bot"
source .venv/Scripts/activate
uvicorn apps.api.app.main:app --host 127.0.0.1 --port 8001 --reload

local agent start up
cd "/d/Desktop/Kims Bot"
source .venv/Scripts/activate
python -m uvicorn apps.agent.kimsbot_agent.server:app --host 127.0.0.1 --port 8765

frontend start up
cd "/d/Desktop/Kims Bot/apps/web"
npm run dev


open new kims bot window
code --new-window "D:/Desktop/Kims Bot"



rm -f "kimsbot-vscode-agent-1.6.14.vsix"

echo "========== REMAINING RELEASE =========="
ls -lh kimsbot-vscode-agent-*.vsix
