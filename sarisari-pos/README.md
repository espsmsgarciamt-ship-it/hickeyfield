# Sari-Sari Store POS with barcode scanning

Based on [sarisari-store-pos](https://github.com/Zula-stdnt/sarisari-store-pos) by Zuriel Anthony Villaluna (MIT, see `LICENSE`).
The starting product list comes from there; the screens and code were rewritten.

## What it does

- Scans product barcodes with a phone camera, or a USB / Bluetooth scanner, with a beep or buzz
- The camera can stay open and add item after item; an item counts again only after it leaves the view
- Adds a new product when the barcode is unknown (name filled from Open Food Facts when it is listed)
- Creates barcodes for items without one, and prints stickers
- Your own categories
- A "Say total" button reads the amount aloud for the customer, in English or Filipino (Tagalog or English numbers),
  and says the change after a sale, automatically or on tap
- Clerks pick their name when they start; receipts and reports show who sold, with sales by clerk
- Works on phones and tablets; held sideways, products and the current sale sit side by side
- Cash sales with change and a narrow printable receipt
- Reports: sales, monthly sales and profit, fast moving products, and old or expiring stock from the dates
  entered when stock arrives
- Editable store name, backup export and import
- Manager (PIN) and store clerk roles; only the manager sees cost prices
- Price list file for clerk phones, without cost prices
- Android app: Bluetooth sync in the store. The manager's phone receives each clerk's sales, cancelled sales and
  items taken off, and sends products and prices back. Pair the phones in Android first; the manager allows each
  clerk and keeps the app open.
- Clerks take single items off a sale freely; cancelling the whole sale needs an approval PIN (the manager can switch this off)
- Green, blue, pink, gradient and dark themes

## Run it

No build step. On a computer:

    npm start        # then open http://localhost:8080

On a phone the camera only works over **https**, so host the folder on any static host
(GitHub Pages, Netlify, Cloudflare Pages).

The PIN keeps a clerk on a shared phone out of the manager screens. It is not strong security:
the data on that phone is not encrypted.

Data is saved in that browser only. Use Settings → Export backup to keep a copy or move it.

## Android app

The APK carries the web app inside it, so it needs no hosting (Android 8 or newer).
Build it on Ubuntu with `android/build.sh`; the script's header lists the packages and the signing key it needs.
Never commit the signing key.

## Tests

    npm test          # store rules and barcodes
    npm run test:e2e  # the app in Chromium with a fake camera (needs Playwright)

If the bars will not read, the camera reads the number printed under them (two matching reads and a
correct check digit). That uses [Tesseract.js](https://github.com/naptha/tesseract.js) (Apache-2.0) in `vendor/ocr/`.

`vendor/zxing.min.js` is [@zxing/library](https://github.com/zxing-js/library) 0.23.0 (Apache-2.0, see `vendor/zxing.LICENSE`).

## Online store (Firebase, free plan)

One product list and all sales shared between phones over the internet. Clerks join by scanning a QR code;
cost prices are readable by owners only. It runs on your own Firebase project on the free **Spark** plan.

1. At console.firebase.google.com create a project, a **Firestore** database (production mode), and turn on the
   **Email/Password** and **Anonymous** sign-in methods.
2. Copy `js/firebase-config.example.js` to `js/firebase-config.js` and fill in your web app's config.
3. Paste all of `firestore.rules` into **Firestore > Rules** and tap **Publish**. Without this nothing works.
4. In the app: Manager > Settings > **Online store**.

A clerk's phone cannot switch to manager, and a phone in an online store does not load files. Removed items
and cancelled sales are reported to owners. Someone who takes the app apart can still record a false sale, so
count stock and cash regularly. After updating the app, publish `firestore.rules` again.

The free plan has daily limits and no automatic backups, so keep exporting a backup now and then.

Tests against a local copy of Firebase (needs Java 21): `npm run test:cloud` and `npm run test:online`.
`npm run build:vendor` rebuilds `vendor/firebase.js` for old Android WebViews.
