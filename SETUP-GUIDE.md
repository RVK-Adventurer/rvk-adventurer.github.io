# Setup (one time)

## 1. Upload the files
On GitHub open the repository > **Add file > Upload files**. Drag in everything from the unzipped folder
(keep the folders as they are) and press **Commit changes**. This replaces index.html, robots.txt and sitemap.xml.

If `.github` does not upload (computers often hide folders starting with a dot): **Add file > Create new file**,
type the name `.github/workflows/seo.yml`, paste the contents of that file, commit.

## 2. Create your access key (this is your admin password)
GitHub > your photo > **Settings > Developer settings > Personal access tokens > Fine-grained tokens > Generate new token**
- Resource owner: the account that owns the site
- Repository access: **Only select repositories** > rvk-adventurer.github.io
- Permissions > Repository permissions > **Contents: Read and write** (nothing else)
- Expiration: 90 days is a good choice
Copy the key. Never paste it into a file, a chat or a message.

## 3. Allow the auto-update
Repository > **Settings > Actions > General > Workflow permissions** > **Read and write permissions** > Save.

## 4. Sign in
Open https://rvk-adventurer.github.io/admin/ , paste the key, tick "Remember" and choose a long PIN phrase
(only on your own device).

## 5. First-time tidy-up (inside the admin)
Health check > **Create thumbnails**, then Health check > **Remove GPS location**, then **Publish**.
The first run takes several minutes; keep the tab open.

# Everyday use
| To | Do |
|---|---|
| Add | **+ Add photos** or drag files onto the page, fill caption and alt text, Save |
| Rearrange | Drag a card, or use the arrow buttons, or set "Position" in Edit |
| Edit / rename / replace | **Edit** on the card |
| Delete | the X button, or tick several and **Delete selected** |
| Make it live | **Publish to website** (nothing changes on the site until you press this) |

**Important:** manage photos only in the admin. The photo list in index.html is generated from
`data/gallery.json`, so hand edits to it are overwritten. If you edit other parts of index.html, always
start from the newest copy on GitHub and leave the `RVK:` comment markers in place.

# Get found on Google (one time)
1. https://search.google.com/search-console > add `https://rvk-adventurer.github.io/` > submit `sitemap.xml`
   > URL inspection > Request indexing.
2. https://www.bing.com/webmasters > import from Search Console.
3. Put the site link on your YouTube, Instagram, LinkedIn and Vishnupedia profiles.

# Security
- Nothing secret is stored in the repository. The key stays in the tab, or encrypted on your device.
- If a device is lost, delete the token on GitHub; it stops working immediately.
- The admin page is public to look at, but cannot change anything without your key.
- Deleted photos remain in the repository's history.
