# Privacy Policy

Meicode has no account, no telemetry and no advertising. Its makers receive nothing from it.

## What stays on this computer

Your settings, recent folders, notes, TODOs, breakpoints, allowed commands, extensions, debuggers, AI keys, GitHub sign-in and the versions of Local History are kept in Meicode's folder in your Windows profile. AI keys and the GitHub sign-in are encrypted with Windows' own protection. Checkpoints of the agent's work are kept in the repository's hidden `.git` folder. In a folder without git they are only in memory.

AI chats are not saved. They are gone when the window closes.

## What leaves it, and when

- **The AI agent:** what you write, the files it reads, the changes it makes and the output of its commands go to the AI provider you chose, with your key. That provider's own privacy policy applies. With Ollama they go to the address in your settings, by default this computer.
- **Inline completions**, if you turn them on: the text around the cursor goes to the provider of the model you chose, while you type. Notes and `.env` files are never sent.
- **AI review**, when you start one: the changed lines and some around them go to the provider of the model you chose.
- **Updates:** Meicode asks GitHub for the newest release when it opens, and when you choose **Check for Updates**. GitHub sees your IP address and Meicode's version. To stop the check at start, turn off **Check at start** in **Settings > Updates**.
- **Extensions:** what you search for goes to open-vsx.org, which also sees your IP address and what you install. Nothing is sent until you search.
- **Debuggers:** installing one downloads it from GitHub (JavaScript and TypeScript) or PyPI (Python), after you agree.
- **GitHub**, once you sign in: Meicode asks GitHub for the pull requests, issues and Actions runs of the open repository, and sends the pull requests you create.
- **LiveShare**, while you share or have joined: the server in your settings gets everyone's name and the network addresses of the computers, but not your files. Those go to the people you let in, encrypted. If a TURN server is set up, it may pass the encrypted data on. To find a way between the computers, Meicode may also ask Cloudflare's STUN server, which sees your IP address.
- **Git:** pull, push and clone talk to your repository's server.
- **Terminals, tasks, workflow steps and debugging** run programs, which may use the network themselves.

Links open in your browser.
