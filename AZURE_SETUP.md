# Azure App Registration for OneDrive Sync

Follow these steps to register your app and get the necessary credentials.

## 1. Create the App Registration
1. Go to the [Azure Portal](https://portal.azure.com/) and sign in.
2. Search for **"App registrations"** in the top search bar and select it.
3. Click **"+ New registration"**.
4. **Name**: Enter a name for your app (e.g., `Open Keep Mobile`).
5. **Supported account types**: Select **"Accounts in any organizational directory (Any Microsoft Entra ID tenant - Multitenant) and personal Microsoft accounts (e.g. Skype, Xbox)"**.
   * *Critical for allowing personal OneDrive users to log in.*
6. **Redirect URI**:
   * Select **"Single-page application (SPA)"** from the dropdown.
   * Enter your Redirect URI.
   * **For Mobile Dev**: Enter `http://localhost` (recommended for local development).
   * **If your app showed a specific URI**: Add that one as well (e.g., `capacitor://localhost` or `http://192.168.x.x`).
7. Click **"Register"**.

## 2. Configure Authentication
1. Once created, go to the **"Authentication"** blade (left menu).
2. Ensure **"v2.0"** is implied (Modern auth usually defaults to this).
3. Under **"Implicit grant and hybrid flows"**, you generally **do NOT** need to check Access tokens/ID tokens if using the MSAL 2.0+ Auth Code Flow (which `msal-browser` uses).
   * *However, if you run into issues, you can try enabling them, but start without.*
4. Ensure your Redirect URIs are listed under **"Single-page application"**.

## 3. Get your Client ID
1. Go to the **"Overview"** blade.
2. Copy the **"Application (client) ID"**.

## 4. Update your Project
1. Open your project's `.env` file (create one in the project root if it doesn't exist).
2. Add the Client ID:
   ```env
   VITE_MICROSOFT_CLIENT_ID=your-copied-client-id
   ```
3. (Optional) If you are using a special redirect URI:
   ```env
   VITE_ONEDRIVE_REDIRECT_URI=http://your-custom-uri
   ```

## 5. Rebuild
After updating the `.env` file, **rebuild your app** locally to apply the changes.

## 6. Web app: a OneDrive sign-in that lasts (Web platform + client secret)

Microsoft ends a sign-in made through a **Single-page application** redirect URI after 24 hours, whatever the app does. So the web app (browser tab and installed PWA) signs in through a **Web** redirect URI instead, and the [`onedrive-token-exchange`](supabase/functions/onedrive-token-exchange/index.ts) Supabase function redeems the code and refreshes tokens with the app's client secret. That sign-in lasts 90 days and renews itself every time it's used. Phones and the Windows app still use MSAL with `openkeep://auth` and need none of this.

Do these before deploying a web build that includes the new sign-in:

1. **Add the Web redirect URIs.** App registration → **Authentication** → **+ Add a platform** → **Web**. Add:
   * `https://app.openkeep.net/onedrive-auth`
   * `http://localhost:8080/onedrive-auth` (for `pnpm dev`; add any other origin you test from, followed by `/onedrive-auth`)

   Leave **Access tokens** and **ID tokens** (implicit grant) unticked. Keep the existing **Single-page application** URI (`https://app.openkeep.net`) for now: web users signed in before this change keep syncing on it until their 24 hours run out, and are then asked to reconnect once, through the new sign-in. It can be removed a few days after release. Don't touch the **Mobile and desktop applications** URI (`openkeep://auth`).
2. **Create a client secret.** App registration → **Certificates & secrets** → **Client secrets** → **+ New client secret**. Pick the longest expiry offered (24 months) and copy the **Value** (not the Secret ID): it's shown only once. Note the expiry date. When it runs out, web users' syncs fail with a "couldn't reach the sign-in service" message (their sign-ins are kept); make a new secret and set it as below, before then.
3. **Give the secret to the Supabase function** and deploy it (it keeps "Verify JWT" on, like `google-token-exchange`):
   ```bash
   supabase secrets set MICROSOFT_CLIENT_SECRET=<the secret's Value>
   supabase functions deploy onedrive-token-exchange
   ```
   `MICROSOFT_CLIENT_ID` is optional and defaults to Open Keep's client ID; set it if you use your own app registration.
4. **API permissions** are unchanged: `User.Read` and `Files.ReadWrite.AppFolder` (delegated). `offline_access` is requested at sign-in and needs no entry.

To check it: in the web app, connect OneDrive. You should come back to `/onedrive-auth` (the address then changes to `/`) and see "Connected to OneDrive as …". In Supabase → Edge Functions → `onedrive-token-exchange` → Logs, a sign-in shows `Success (hasRefreshToken=true, …)`. A rejection is logged with Microsoft's AADSTS code, for example AADSTS50011 (redirect URI not registered under Web) or AADSTS7000215 (wrong secret: use the Value, not the Secret ID).
