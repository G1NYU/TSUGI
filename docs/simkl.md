# SIMKL integration — R2

## Current slice (R2a)
Use Watch settings → Connections → SIMKL. Create your own client ID in [SIMKL developer settings](https://simkl.com/settings/developer/). Request the PIN, open the official verification page in a browser, approve the app, and click Check connection after the provider's interval. No client secret or third-party identifier is embedded. The native registry validates the returned account before storing credentials in the existing protected Windows profile snapshot. Disconnect removes local credentials only; revoke separately in [Connected apps](https://simkl.com/settings/connected-apps/). No automatic tracking in this slice. No live credentials used in tests.

## Contract
- [Authentication](https://api.simkl.org/authentication), [PIN request](https://api.simkl.org/api-reference/simkl/get-pin), [PIN poll](https://api.simkl.org/api-reference/simkl/check-pin), [account settings](https://api.simkl.org/api-reference/simkl/get-user-settings). Inspect only required account ID/name; ignore other personal fields. Fixed HTTPS API origin, redirect refusal, bounded responses, no arbitrary provider URLs, no logs of tokens. A fresh device-code response while polling means the original attempt expired.
- Reference: [Umbrella SIMKL auth](https://github.com/umbrellaplug/umbrellaplug.github.io/blob/master/piers/plugin.video.umbrella/resources/lib/modules/simkl.py), auth/auth_loop behavior only; independent implementation, do not copy credentials or GPL code.
- [Status rules](https://api.simkl.org/conventions/list-statuses), [list writes](https://api.simkl.org/api-reference/simkl/add-to-list), [sync guide](https://api.simkl.org/guides/sync). R2b will use verified exact IDs and separate status from watch events. No eager repeated full pulls or background polling without active interaction. Remove-from-history is potentially destructive, must be explicit and confirmed.

## Acceptance
Native PIN parsing, expiry/replacement, bounded polling, exact account verification, no secret display, transactional profile persistence and profile-switch revocation; browser UI fixture and real registered account verification outstanding. R2b/R3/R4/R5 remain open.
