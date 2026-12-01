# Section archive (format `josefyang-section/1`)

A section archive is a zip file that holds **one section** of a project page: one module, its text and its media. Import it from the project editor (**Import a section (.zip)**) to add it to a project or to replace one existing section. It only ever changes the **draft**. The live page changes when you publish.

A full project is a different format, [`josefyang-project/1`](PROJECT-PACK.md). The two are not interchangeable: `project.json` and `section.json` must not appear in the same zip.

## What is inside the zip

```
hero-demo.zip
  section.json          required, at the top level
  media/
    poster.webp         images: webp, png, jpg, jpeg, avif
    demo.mp4            videos: mp4 (H.264 + AAC, "faststart")
```

Zip the *contents* of the folder (so `section.json` is at the top of the zip), not the folder itself. `__MACOSX/` and `.DS_Store` are ignored.

## section.json

```json
{
  "format": "josefyang-section/1",
  "moduleId": "showcase-media",
  "name": "Chronos runway demo",
  "content": { }
}
```

- `format` must be exactly `josefyang-section/1`.
- `moduleId` is **one** registered module that is allowed on project pages (the list is in [AUTHORING-PROMPT.md](AUTHORING-PROMPT.md), generated from the registry). Anything else is refused.
- `name` is optional and only used in the preview shown before the import.
- `content` holds that module's fields. Field values have exactly the same shapes as in `project.json` sections ([PROJECT-PACK.md](PROJECT-PACK.md), "How each field value is written"). Leave a field out and it takes the module's default.
- Images and videos are written as `{ "file": "media/x.webp", "alt": "...", "mode"?: "...", "focal"?: {...} }`. Only files inside `media/` are permitted, and every referenced file must be in the zip.

## Limits (same as a full project pack)

- zip file: **90 MB** compressed
- unpacked: **80 MB** in total (counted from the real bytes while unpacking; a zip that lies about its sizes is refused)
- at most **60 files**
- images up to **20 MiB** each, videos up to **25 MB** each
- every media file's first bytes must match its extension (JPEG, PNG, WebP, AVIF or MP4). Executables, HTML, JavaScript, SVG and anything else are refused, whatever they are named.
- paths: `section.json` and `media/<name>` only. File names use letters, numbers, `.`, `-` and `_`.

## What the import does

1. The archive is unpacked and checked in a background worker, so the admin stays responsive. Progress is announced, and **Cancel** stops it.
2. The **dry run** shows the target project, the revision it was checked against, the module, the assets and what will happen.
3. You choose:
   - **Insert** after the selected section, at the end, or at the top. The new section gets a fresh stable id (`<moduleId>`, then `<moduleId>-2`, ...).
   - **Replace** one existing section **of the same module**. The section keeps its stable id and its position; only its content changes.
4. Files upload privately under a lease. If you cancel before saving, those uploads are removed. The save is one request against the reviewed revision.
5. If the project was saved again after the dry run, nothing is imported ("check again"). If the save request gets no answer, the admin checks what happened before offering a retry.

Other sections, later edits and the live page are untouched.

## Export one

In the project editor, **Export this section (.zip)** writes this same format, so export then import round-trips.

## Check from the terminal

```
npm run pack:check -- packs-sections/chronos-media-demo     # a folder
npm run pack:check -- path/to/section.zip                   # a zip
```

This runs the same code as the browser worker. `npm run pack -- chronos-media-demo` zips a section folder into `dist-packs/`.

An example lives in `packs-sections/chronos-media-demo/` (a `showcase-media` section from the Chronos project).

## Common errors

| What you see | Meaning |
| --- | --- |
| "section.json is missing from the top level" | You zipped the folder, not its contents. |
| "there is no module called ..." / "cannot be used on project pages" | `moduleId` is not a registered build-page module. |
| "the file ... is not in the zip" | A `file` points at something missing from `media/`. |
| "... is really a PNG file; its name says WEBP" | The content does not match the extension. Re-export it. |
| "... is a Windows executable / HTML / an SVG" | Only real images and MP4 videos are accepted. |
| "larger than the zip says" | The zip's declared sizes do not match its real content. |
| "This is a full project pack" | Use **Import project** instead. |
| "check again" after a 409 | The project was saved after you checked. Review again and retry. |
