"""Request a one-time VS Code extension registration code from the running agent."""

import json
import urllib.error
import urllib.request


AGENT_URL = "http://127.0.0.1:8765"


def main() -> None:
    request = urllib.request.Request(
        f"{AGENT_URL}/extension/bootstrap",
        data=b"{}",
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    try:
        with urllib.request.urlopen(request, timeout=5) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        print(f"Bootstrap request rejected: HTTP {exc.code}")
        raise SystemExit(1) from None
    except (urllib.error.URLError, TimeoutError):
        print("The local agent is not reachable at 127.0.0.1:8765.")
        print("Start the local agent, then run this command again.")
        raise SystemExit(1) from None
    except (ValueError, OSError):
        print("The local agent returned an invalid bootstrap response.")
        raise SystemExit(1) from None

    code = payload.get("code")
    expires_in = payload.get("expires_in")

    if not isinstance(code, str) or len(code) < 32:
        print("The local agent did not return a valid registration code.")
        raise SystemExit(1)

    print()
    print("Kims Bot VS Code Extension Registration")
    print("---------------------------------------")
    print("One-time registration code:")
    print()
    print(code)
    print()
    print("In VS Code, run:")
    print("Kims Bot: Connect Local Agent")
    print()
    print(f"This code expires after {expires_in} seconds and can only be used once.")
    print("Do not share this code with anyone.")


if __name__ == "__main__":
    main()
