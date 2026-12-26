# Devant TV remote

A simple phone remote for Devant smart TVs that run VIDAA, such as the 43UHD206.
There are two ways to use it:

- **Android app** (`android/`): talks to the TV directly. Needs Android 8 or newer.
- **Any phone, through a computer** (`remote.py`): a computer on your Wi-Fi runs it, and your phone
  opens it as a web page.

Both have been tested against a simulated TV, not yet a real one.

## Use the Android app

1. Copy `devant-remote.apk` to your phone and open it. Allow installing from this source if asked.
2. Turn the TV on, and connect the phone to the same Wi-Fi.
3. Open **TV Remote** and type the 4-digit code the TV shows. You normally only do this once.

`android/build.sh` builds the APK.

## Use it through a computer

1. Install [Python](https://www.python.org/downloads/) 3.9 or newer on the computer.
2. Turn the TV on. The TV, computer and phone must be on the same Wi-Fi.
3. In this folder, run `python3 remote.py` (on Windows: `py remote.py`).
   If the computer asks about network access, allow it for private networks.
4. Open the address it prints in your phone's browser.
5. Type the 4-digit code the TV shows. You only do this once.

Keep the original remote: this one may not be able to turn the TV on.

## If something goes wrong

**The TV isn't found.** Look up its IP address in the TV's network settings and run
`python3 remote.py --tv 192.168.1.50` with that address.

**The TV asks for a certificate.** Newer VIDAA software only accepts remotes that hold the
certificate inside the official VIDAA phone app. It isn't included here because it isn't ours to
share. [vidaa-toolkit](https://github.com/Akhilgovind02/vidaa-toolkit#obtaining-the-client-certificate)
explains how to get it from your own copy of the app. Save the two files in this folder as
`vidaa_cert.pem` and `vidaa_key.pem`, then tap **Try again**. In the Android app, tap
**Choose certificate file** and pick the `.p12` file itself.

**Start over.** Delete `remote-data.json`, which holds the pairing. Keep that file private.
In the Android app, clear the app's storage in the phone's settings.

## Tests

`python3 -m unittest` (needs `openssl`). `android/test_android.py` says how to test the app.

Unofficial, and not connected to Devant, Hisense or VIDAA.
