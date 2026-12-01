# A&P Study Guide on Netlify — sign-in, saved progress, admin view (no third-party services)

## How progress is stored
- **localStorage is the primary store.** Each guide saves to the browser on every change (as it always did), so it works offline.
- **Netlify Blobs is the background mirror.** After sign-in, progress is also saved to the student's account so it follows them
  to other devices, and so you (the admin) can see it. localStorage alone can't be seen from another browser.
- Offline or server down? Known students still get in and keep studying from localStorage; sync resumes next visit.

## Deploy (everything lives on Netlify: pages, function, and stored data)
Pick one:
- **Git (no terminal needed):** put this folder in a GitHub repo → Netlify → Add new site → Import from Git.
  Leave the build command empty and set the publish directory to `.`. Netlify installs the dependency automatically.
- **CLI:** in this folder run `npm install`, then `npx netlify-cli deploy --prod`. Run the install first so the CLI
  can bundle `@netlify/blobs` with the function.
Plain drag-and-drop of the folder is not recommended: it isn't documented to install the function's dependency.

## Environment variables (Site configuration → Environment variables)
| Name | Required | What it is |
|---|---|---|
| `JWT_SECRET` | yes | Any long random string (32+ chars). Signs login tokens. Keep it private. |
| `ADMIN_EMAIL` | yes | Your email (comma-separate for several admins). Whoever signs up with it becomes admin. |
| `SIGNUP_CODE` | optional | If set, new accounts must enter this class code — stops strangers from creating accounts. |
Redeploy after adding them.

## First run
Open the site → **Create account** with your ADMIN_EMAIL address → an **Admin** button appears in the header → `/admin/`.

## This is one of two separate sites
This folder is only the A&P Study Guide. The other guide is its own folder and its own Netlify site, with its own accounts, stored progress and admin page. Deploy each folder as a separate site. Accounts are not shared between the two, so students sign up on each site they use. You can reuse the same JWT_SECRET, ADMIN_EMAIL and SIGNUP_CODE values on both.

## Admin page
Roster with quiz averages, cards known, study days and last active; click a student for per-chapter scores.
**Reset password** lets you set a new password for a student who forgot theirs (there's no email service).

## Notes
- No login-attempt throttling is built in; passwords are hashed with scrypt. A class code is a good extra guard.
- The guide pages themselves are public HTML (anyone with the URL can view them); only accounts and progress are protected.
