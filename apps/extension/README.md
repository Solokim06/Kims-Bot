# Kims Bot VS Code Extension

Secure VS Code bridge for the Kims Bot local agent.

## Connect

1. Start the Kims Bot local agent.
2. Generate a one-time extension bootstrap code using:
   `python -m apps.agent.kimsbot_agent.bootstrap`
3. In VS Code, run **Kims Bot: Connect Local Agent**.
4. Enter the one-time code.
5. Select a workspace and approve generated file writes when prompted.

The extension stores its own credential in VS Code SecretStorage.
It never receives the cloud device credential or Groq API key.
