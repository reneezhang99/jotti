# Jotti

A personal notebook for iPhone, iPad and Mac. Start with a blank page, mix text and checklists, then fold long lists into sections. Pin notes, reuse items from your library, or type `@today` in a title or note. It becomes `@yesterday` the next day, then shows the full date. Tap a date to change it or use the Date menu for a different day.

<img src="Screenshots/01-notes.png" width="30%" alt="Pinned notes"> <img src="Screenshots/02-coast.png" width="30%" alt="Weekend packing list"> <img src="Screenshots/04-dinner.png" width="30%" alt="Dinner plans in dark mode">

## Run locally

Use Xcode with macOS 15+ or an iOS 18+ simulator. Run `zsh build` for Mac or `zsh build 'generic/platform=iOS Simulator' ios` for a simulator build. These compile checks use the LOCAL flag and disable cloud sync and code signing. For a standalone preview, open App/index.html in a browser. The native bridge, share extension and widget require Xcode.

## Make your own signed fork

1. Replace `com.example.jotti` throughout the project with a unique reverse-DNS identifier. Replace `YOURTEAMID` with your Apple developer team ID. Select your own signing team in all three targets.
2. Register the matching App Groups and private CloudKit container in Signing & Capabilities. Use a separate URL scheme if installing alongside Jotti.
3. Run the Jotti scheme. For cross-device sync use the same iCloud account and CloudKit environment on both devices. Deploy your development schema to production before testing with TestFlight.

SwiftUI hosts the offline WebKit editor. SwiftData stores each note as a single record. Avoid simultaneous edits to the same note across devices. This source snapshot contains no personal notebook or signing profiles.

## Date shortcut test

With Node.js installed, run `npm install --no-save playwright`, then `npx playwright install webkit` and `node today-test.cjs`.
