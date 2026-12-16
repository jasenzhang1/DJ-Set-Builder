# Crate: DJ Set Builder

A static web app for finding new tracks, building a personal library to fill your Rekordbox collection, and sequencing sets that alternate **party anthems** with **tech house groovers**.

There's no build step and no server. It runs on GitHub Pages.

## Features

- **Search all music**: the search bar at the top of Discover searches Deezer's full catalog for any artist or track, with 30-second clips and artist pages (top 50 tracks). With a YouTube API key it also searches YouTube, for remixes, edits and bootlegs that aren't on streaming services. Paste any YouTube link to play the full video and save it to your library, with no key needed.
- **Discography**: every artist page has a **Discography** tab: all their albums, EPs, singles and compilations on a timeline by year (newest or oldest first), with filters for each type. Tap a release to open it like a dropdown and play its songs; **▶ Play all**, or ▶ on any song, plays on through the rest of the release.
- **Discover**: hand-curated "crates" of viral tracks, party anthems and tech house groovers. Each pick says why it was chosen and links to its source. Every track has quick search links for Beatport, Traxsource, Spotify, YouTube and SoundCloud. Each crate also lists recent DJ sets and live charts to dig through.
- **Library**: tap ♡ to save a track. Edit BPM, Camelot key, energy, rating and tags, and tick **In RB** once the track is in your Rekordbox collection. You can add any track by hand, export to CSV, or copy a shopping list of tracks you don't own yet.
- **Feed**: press **+ Follow** on any artist page. The Feed tab lists their new singles, EPs, albums and remix singles from the last 45 days, plus new YouTube remixes if you've added a YouTube key. It checks on its own the first time you open the app each day, and you can open any release to play or save its tracks.
- **Verified track facts**: saved tracks are looked up in MusicBrainz, an open, community-checked database, by ISRC (the recording's industry ID). This gives the full artist credit and the original release year and album, not a later reissue or soundtrack. Label, genre and a BPM estimate come from the label metadata Deezer carries. A ✓ marks verified tracks, and hovering a value shows its source. Tracks are filled in automatically in the background, older ones included; **Fill in info** re-checks anything still missing. BPM and key come from [GetSongBPM](https://getsongbpm.com), the database behind getsongkey.com, through its official API. Register for a free key at getsongbpm.com/api and paste it in Connect; the site's footer links back to GetSongBPM, as their terms require. Without that key, or for songs GetSongBPM doesn't have, the app analyzes the track's 30-second preview in your browser. Like DJ software it finds the tempo from the beat pattern and the key from which notes dominate. These estimates are shown in grey. In testing, BPM was usually within 1.5 of the published value, and keys were often right or one step away on the Camelot wheel. **Analyze files**, or importing your Rekordbox collection, replaces both with an analysis of the full track.
- **No duplicates**: the library keeps each song once. A single, its album version, a compilation copy, "(Original Mix)", "- Single Version", "(feat. …)" in the title and remasters all count as the same song (same recording ID, or same title and main artist within 8 seconds of each other in length). Remixes, VIPs, live, acoustic and instrumental versions, and edits of a clearly different length, stay separate. Saving a copy from anywhere (search, crates, the Add track dialog, Rekordbox import, file analysis, Gist sync) is refused, and the message names the copy you already have. **Find duplicates** in Library (it shows a count when it finds any) lists songs that are in the library more than once, for example from before this check existed. Pick the copy to keep (the best one is picked for you: the one in Rekordbox, with your tags, rating and plays) and merge: tags are combined, the best rating and the play counts carry over, blanks are filled in from the other copies, and sets point to the kept copy. **Not duplicates** tells it two tracks really are different, so they aren't flagged again.
- **My Tags**: your own tags in groups, like Rekordbox's My Tag (starters: Situation, Components, Mood; change them in **Manage tags…**). Tap a track's My Tag cell to tag it, or tick several rows and press **Tag…** to tag them all. The tag bar above the table filters the library. The set builder can use only tracks with one tag, and it opens with an Opener or Warm-up track and ends on a Closer when you've tagged some.
- **Analyze files**: in Library, press **Analyze files** and drop in audio files or a whole folder (MP3, WAV, FLAC, M4A/AAC, OGG; AIFF only in Safari). Like Rekordbox's track analysis, it reads BPM and key from the whole song, in your browser, without uploading anything. It also reads the files' tags (title, artist, album, year, genre, label). The BPM is our own reading, snapped to a whole number when the track is that close, and kept within a range you choose (70–140, 80–160 or 90–180) so drum & bass doesn't come out at half speed. A key already tagged by Beatport or Mixed In Key is used as it is. Files are matched to library tracks by title and main artist ("Cola (Original Mix)" by "CamelPhat, Elderbrook" finds "Cola" by CamelPhat & Elderbrook) and their BPM and key replaced; files that aren't in the library yet are added. Values you typed yourself are never overwritten. Analysis runs in a background worker, at about 2 seconds for a 4-minute track.
- **Rekordbox**: the Library uses Rekordbox's columns (Album, Genre, BPM, Key, Camelot, Time, Year, Rating, Label, Remixer, Comments, My Tag, Play Count, Date Added), and **Columns** chooses which ones show. **Rekordbox → Import collection XML** brings in Rekordbox's own BPM and key analysis, ratings, play counts and file locations. **Export sets as Rekordbox XML** turns your saved sets into playlists Rekordbox can import.
- **Set builder**: generates a set from your library. Groovers carry the floor and an anthem lands every N tracks. The next track is picked by Camelot compatibility, BPM jump and an energy curve (warm-up → peak → closer). Transitions with key clashes or big BPM jumps are flagged. You can reorder, save and export sets as text or CSV.
- **Previews**: press ▶ on any Discover track to hear it. By default it plays Apple Music's 30-second clip, which is usually cut around the hook, with Deezer as a fallback. No account is needed. Space bar pauses and resumes.
- **Connect**: optionally play through **YouTube** (your own free YouTube Data API key; the video starts about 30% in, near the first chorus) or **Spotify** (log in with your own Spotify developer app's Client ID: full tracks if you're logged in to Spotify, otherwise 30-second clips). With Spotify connected you can also copy your whole library to a private "Crate Library" playlist.
- **DJ Sets**: browse real DJ sets and their tracklists from [MixesDB](https://www.mixesdb.com), a community-edited database whose API the app reads directly. Search a DJ, festival, club or radio show (every set is filed under those, so "FISHER" lists FISHER's sets, newest first), see the latest sets, or tap a DJ you follow. A set shows its recording (YouTube, SoundCloud or Mixcloud) and its timestamped tracklist: tap a time to play the set from there, or **Hear the transition** to start 30 seconds before the next track comes in. Songs in your library show BPM and key, and each transition shows the BPM change and whether the keys mix harmonically. Preview or save any track. **☆ Save** keeps a set, tracklist included, so it opens offline and syncs to your other devices; a saved tracklist is updated when MixesDB users fill in more of it. In the Set Builder, **Import my saved DJ sets** turns them into transition data. 1001tracklists has no API and blocks apps, so the app links to its search instead.
- **Festivals**: search a festival (or club night or series) to get a rundown of who played: EDC Las Vegas, Ultra 2024, Tomorrowland, Coachella, Creamfields, Boiler Room and so on, or tap one of the festival shortcuts. Short names work (EDC, UMF, Ultra, EZoo, ADE), and a city or year after the name narrows it ("EDC Las Vegas 2024"). Each edition (year and city) lists its artists by day, with their stage; find an artist with the filter box and open their set. The lineup is built from the sets posted on MixesDB, so it isn't the full bill. With a YouTube API key (Connect), full sets the festival or fans posted on YouTube are added, and their tracklists come from the video descriptions.
- **Watch a set**: opening any set (from search, a festival lineup, your saved sets or a pasted tracklist) goes to its own page, with a link you can bookmark or go back to. The recording plays big, with a timeline under it: one coloured block per track, sized by how long it plays, with a playhead that moves with the video. Click a block (or a track in the list, or use ⏮ ⏭ and the ← → keys) to jump to it. **Now playing** shows the current song, how far through it is, what it was layered with and, for songs in your library, how BPM and key moved from the last one; **Next** counts down to the next track. ♥ saves any song (layered ones too) to your library, and **▶ Original** pauses the set and plays a clip of the original. YouTube and SoundCloud recordings follow along; Mixcloud plays but can't be followed. A set with no recording asks for its YouTube or SoundCloud link.
- **Paste a tracklist**: for sets MixesDB doesn't have, open the set on 1001tracklists (or anywhere), copy its tracklist and paste it in DJ Sets → **＋ Paste a tracklist**, with the page's link if you like. The app reads the cue times, artists, titles, labels and "w/" layered tracks from the copied text, ignoring button text, and fills in the DJ, event and date from the set's title line or the 1001tracklists link. Add the recording's YouTube, SoundCloud or Mixcloud link to get the transition buttons. The set is saved with your other sets, syncs to your devices and can be imported into the Set Builder. The app never fetches 1001tracklists pages itself: they block apps and don't allow automated copying.
- **Backup & sync**: the library lives in your browser's localStorage. Download or restore a JSON backup. To use the app on your phone and other computers, paste a GitHub token that has only the `gist` scope in the Sync tab on each device. Sync is then automatic, through a **private GitHub Gist**: changes are sent a few seconds after you make them, and other devices' changes arrive when the app opens, when you come back to it, and every minute while it's open. The library, sets, crates, follows, My Tags and the Set Builder's saved data all sync. A new device finds the Gist by itself. If two devices change things before either has synced, the changes are merged: nothing either device added is lost. The Gist holds `crate-library.json` (the library) and `set-builder.json`; the code is in `js/sync.js`.

## Making your own crates

Press **+ New crate** in Discover and type what it should be about, like "songs from 2015" or "melodic bass like ILLENIUM".

- **With an Anthropic API key** (paste it in Connect): Claude Opus 5.5 searches the web and hand-picks 25–40 real tracks. Each pick gets a reason, a role (anthem or groover) and a source, and the crate also lists related DJ sets and charts. The key stays in your browser and is sent only to api.anthropic.com. Usage is billed to your Anthropic Console account, usually well under a dollar per crate.
- **Without a key**: the most-followed matching Deezer playlist becomes the crate.

Your crates appear under "Your crates" in the dropdown. They're stored with your library, so file backups and Gist sync include them.

## Adding curated crates to the site

Crates are JSON files in `data/drops/`, registered in `data/index.json`. To refresh the list, ask Claude something like:

> Search the web for the most viral songs, recent sets, and curate new party anthems + tech house groovers.

Claude adds a new `data/drops/YYYY-MM-DD.json` file and registers it in the index. Older crates stay selectable from the dropdown.

Track fields: `title`, `artist`, `role` (`anthem` | `groover` | `other`), `genre`, `tags`, `why`, `source`. BPM and key are left blank in crates on purpose, so take them from Rekordbox's analysis of your actual files.

## Deploying to GitHub Pages

1. In the repo, go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**. You only do this once.
2. The `Deploy to GitHub Pages` workflow publishes the site on every push to `main`, at `https://jasenzhang1.github.io/DJ-Set-Builder/`.

## On your phone

The layout adapts to phones with a bottom tab bar and card-style library rows. To use it like an app, open the site and choose **Share → Add to Home Screen** on iPhone (Safari), or **⋮ → Add to Home screen** on Android (Chrome).

## Running locally

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

(Opening `index.html` as a `file://` page won't load crates, because browsers block `fetch` there.)

## Set Builder (React app)

`set-builder/` holds a separate React + TypeScript app that mines DJ sets into a transition graph and builds sets along an energy/BPM curve. See [set-builder/README.md](set-builder/README.md) for details. Run it with `cd set-builder && npm install && npm run dev`.

On GitHub Pages it is built automatically and served at `https://jasenzhang1.github.io/DJ-Set-Builder/set-builder/`.
