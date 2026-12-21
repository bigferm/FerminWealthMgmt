# Set up Ferminal on your PC

Ferminal runs entirely on your own Windows computer. You connect your own accounts and your own Claude login. Nothing is shared with whoever sent you this, and they can't see your data.

The app opens and tracks accounts without Claude. You only need Claude for the parts listed in [step 3](#3-connect-claude-optional).

## 1. Install what it needs

- **Windows 10 or 11**
- **[Git for Windows](https://git-scm.com/downloads/win)**, which includes Git Bash. The default options are fine.
- **[Python](https://www.python.org/downloads/) 3.10 or newer.** On the first installer screen, tick **Add python.exe to PATH**.

## 2. Download and install Ferminal

Open **Git Bash** from the Start menu and run these one at a time:

```bash
cd ~/Documents
git clone -b desktop https://github.com/bigferm/FerminWealthMgmt.git
cd FerminWealthMgmt
./install-windows.sh
```

Keep the `-b desktop` part. Without it you get an old version.

The first install takes a few minutes. When it says **Done**, open **Ferminal** from your Desktop or Start menu. It starts empty. The app runs from this folder, so don't move or delete it.

To have Ferminal start when you sign in to Windows, run `./install-windows.sh -Autostart`.

**Updates:** when there is a new version, an **Update ready** button appears in the top bar. Click it and the app updates and restarts. Your accounts and data stay as they are.

## 3. Connect Claude (optional)

Two parts of Ferminal use Claude, and they sign in and bill separately:

| Part | What it needs | Who pays |
|---|---|---|
| **Robinhood through Claude**: shows every Robinhood account you have | Claude Code, signed in to your paid Claude plan | Counts toward your Claude plan's usage |
| **Research**: the three agents, Workflows, and Claude's help with rebalancing and What if questions | An Anthropic API key | Billed per use to your Anthropic Console account, on top of any Claude plan |

### Claude Code, for Robinhood through Claude

You need a paid Claude plan. The free plan doesn't include Claude Code.

1. Open **PowerShell** from the Start menu and run:

   ```powershell
   irm https://claude.ai/install.ps1 | iex
   ```

2. Open a new PowerShell window, run `claude`, and sign in with your own Claude account in the browser.

Then follow [Robinhood through Claude](#robinhood-through-claude) below.

### API key, for Research

1. Sign in at [platform.claude.com](https://platform.claude.com), add credit, and create an API key.
2. In Git Bash, open Ferminal's settings file:

   ```bash
   notepad ~/Documents/FerminWealthMgmt/.env
   ```

3. Paste the key after `ANTHROPIC_API_KEY=`, save, then close and reopen Ferminal.

**The agents start running on their own once a key is set**, as long as the app is open: Market brief every 2 hours, Investing every 12, Side income every 24. To spend less, raise the `AGENT_INTERVAL_...` numbers (in minutes) or set `AGENT_EFFORT=low` in the same file. You can also set a spend limit in the Anthropic Console.

The app's Research page also suggests `ant auth login`. On Windows, Ferminal doesn't detect that sign-in yet, so use a key.

**Using both parts?** Once a key is in `.env`, the Robinhood sync uses it too instead of your Claude plan, and the connector you added on claude.ai stops working for it. Use the [other setup](#if-you-also-set-an-api-key) below.

## 4. Connect your accounts

Press `8`, or click **Accounts** in the top bar. Connect only what you use. Every connection is read-only: Ferminal can't place trades or move money. Passwords and keys are saved in Windows Credential Manager on your PC.

### Robinhood

There are two ways. You can use either or both; your main account won't be counted twice.

#### Sign in directly

Shows your main individual account. No Claude needed.

1. On the **Robinhood** card, click **Connect**.
2. Enter your Robinhood email and password. Add the authenticator code only if you use an authenticator app.
3. Approve the login in the Robinhood app, or type the code Robinhood sends you.

Robinhood has no official API for personal apps, so this uses an open-source library called `robin_stocks`.

#### Robinhood through Claude

Shows all your Robinhood accounts. Install [Claude Code](#claude-code-for-robinhood-through-claude) first.

1. Go to [claude.ai/customize/connectors](https://claude.ai/customize/connectors) with the same Claude account and add a custom connector:
   - Name: `Robinhood MCP` (exactly this, because Ferminal looks for it by name)
   - URL: `https://agent.robinhood.com/mcp/trading`
2. Connect it and sign in to Robinhood.
3. Restart Ferminal, open **Accounts**, and click **Sync now** on the **Robinhood through Claude** card. After that it refreshes every 4 hours while the app is open.

Robinhood may ask you to open a separate MCP account while you sign in. This connector lets Claude read all your Robinhood accounts, and lets it trade in that MCP account if you ask it to in Claude. Ferminal itself only allows the read tools.

##### If you also set an API key

Add Robinhood to Claude Code directly instead of on claude.ai:

1. In PowerShell, run:

   ```powershell
   claude mcp add --scope user --transport http robinhood-trading https://agent.robinhood.com/mcp/trading
   ```

2. Run `claude`, type `/mcp`, choose **robinhood-trading**, and sign in to Robinhood.
3. Add this line to Ferminal's `.env` file, then restart Ferminal and click **Sync now**:

   ```
   RH_MCP_SERVER=robinhood-trading
   ```

Each sync is then billed to your API key.

### Charles Schwab

Schwab only lets personal apps in through its developer program, so the first time takes a while.

1. Create an account at [developer.schwab.com](https://developer.schwab.com).
2. Create an app there:
   - API product: **Accounts and Trading Production**
   - Callback URL: `https://127.0.0.1:8182` (exactly this, with no slash at the end)
3. Wait until the app's status says **Ready For Use**. "Approved - Pending" isn't ready. It can take a few days.
4. In Ferminal, click **Connect** on the **Charles Schwab** card, enter the app key and secret, and click **Open Schwab login**.
5. Log in with your normal Schwab brokerage login and approve access.
6. Your browser lands on a page that shows an error. That's expected. Copy the full address from the address bar, paste it into Ferminal, and click **Finish connecting**.

Schwab makes you repeat the login every 7 days. Click **Manage** on the card, leave the key and secret blank, and do steps 4 to 6 again.

### Banks and credit cards

These connect through [Plaid](https://plaid.com). Your bank password goes to Plaid and your bank, never to Ferminal.

1. Sign up at [dashboard.plaid.com/signup](https://dashboard.plaid.com/signup) and apply for the free **Trial** plan, which works with real banks. Plaid verifies your identity, and most people are approved automatically.
2. In the Plaid dashboard, find **Developers > Keys** and copy the client ID and the **Production** secret.
3. In Ferminal, click **Connect** on the **Banks and credit cards** card, paste both, set Environment to **Production (real banks)**, and click **Save keys**.
4. Click **Link a bank** and log in to your bank. Repeat for each one.

The Trial plan allows 10 bank connections in total, and removing one doesn't give the slot back.

To try it with fake banks first, use the Sandbox secret and environment, and log in with `user_good` / `pass_good`. Click **Disconnect** on the card before you switch to Production.

### Any other bank

1. Download your transactions as a CSV file from the bank's website.
2. On the **Upload a statement** card, click **Connect**, fill in the bank, account name and type, and upload the file.

Upload a newer file with the same bank, account name and type to replace the old one.

## If something goes wrong

| Problem | Fix |
|---|---|
| `Python 3.10+ not found` | Reinstall Python with **Add python.exe to PATH** ticked, open a new Git Bash window, and run `./install-windows.sh` again |
| Robinhood card says **Needs Claude Code on this PC** | Install Claude Code (step 3), then restart Ferminal |
| Robinhood through Claude says **Last sync failed** | Check that the connector is named `Robinhood MCP` and is connected. If you set an API key, use [this setup](#if-you-also-set-an-api-key) |
| Schwab stopped updating | The 7-day login ran out. Click **Manage** and log in again |
| Research says the agents are off | Add an API key to `.env` and restart Ferminal |
| The window doesn't open | Look at the end of `data/desktop.log` in the FerminWealthMgmt folder |

Don't send anyone your `.env` file or the `data` folder. They hold your keys and account data.

## Remove it

1. In Ferminal, click **Disconnect** on each account you linked, then close the app.
2. Delete the Ferminal shortcuts and the `FerminWealthMgmt` folder.
3. Remove the Robinhood connector at [claude.ai/customize/connectors](https://claude.ai/customize/connectors), and delete your API key in the Anthropic Console, if you made them.
