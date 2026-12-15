# ScouterBird

Build ScouterBird following the two attached documents: "MASTER BUILD PROMPT — UNIVERSAL AI COMPOSER" and "BRAND IDENTITY & PRODUCT NAMING — SCOUTERBIRD". Name the project ScouterBird.

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/4726f3a5-fdb6-40f4-9301-32b839fc7fe4).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```

## Browser extension

The Chromium extension is in `extension/`. It maintains a live local index of open tabs and only reads page contents after you explicitly request a scan. It can scan the current tab, checked tabs, or up to 40 readable tabs, then attach their source URLs and text to the next ScouterBird composer question when the desktop app is running.

See [extension installation and privacy notes](extension/README.md). A GitHub Actions workflow packages the folder as a ZIP artifact whenever the extension changes on `main`.
