# Eclipse add-on compatibility

TSUGI supports add-ons that expose the standard Eclipse music search and stream resources, respond to desktop cross-origin browser requests, and provide compatible direct audio or HLS. A private add-on URL is a credential: do not copy it into logs, fixtures, or bug reports.

A readable manifest is not proof of playback access. An add-on may expose track resolution but no search, advertise protected playback, or deny content requests even when its manifest is reachable. If a readable manifest advertises Widevine or FairPlay but offers no search, TSUGI explains why it cannot connect instead of implying a broken URL. A transport failure is reported separately. An HTTP access refusal is not a missing track and must not silently trigger cross-provider fallback.

See the [Eclipse add-on developer guide](https://www.eclipsemusic.app/docs#eclipse-only-addons) for its distinction between ordinary add-ons and Eclipse-only content access. TSUGI does not acquire or reuse official-client credentials, remove DRM, or claim support for a protected partner integration without a documented, authorized flow.
