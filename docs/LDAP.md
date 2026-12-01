# Connecting TaigAYA to LDAP

At this site the network username is `p` + the worker ID (for example `p12345`), with the LDAP password. TaigAYA uses that same rule for every account it creates. So a person made with **Add user** and the same person signing in through LDAP are one Taiga account, not two.

## Recommended setup: LDAP first, local accounts as backup

Set `TAIGAYA_LOGIN_TYPE=ldap` and keep `LDAP_FALLBACK=normal`. This is better than LDAP only:

| | LDAP first + local backup (recommended) | LDAP only |
| --- | --- | --- |
| Workers | Sign in with their ID (or `p<ID>`) and LDAP password | Same |
| `admin` account | Works. It is a local account, not in LDAP | Locked out |
| LDAP server down | Workers still sign in with their last LDAP password, saved by `LDAP_SAVE_LOGIN_PASSWORD=True` | Nobody signs in |
| Add user | Places a person in a team and role before their first sign-in | Not needed, but then teams are set after the fact |

How the pieces fit:

- **Add user** creates `p<ID>` with the starting password (`TAIGAYA_DEFAULT_PASSWORD`). The person can sign in right away, even before LDAP is set up, and must then pick their own password.
- Once LDAP is on, the person signs in with their **LDAP password**. The LDAP plugin keeps the LDAP name as the Taiga username (see `packaging/taiga-back/taigaya_settings.py`), so it should land on the existing `p<ID>` account and keep its team and role. TaigAYA sees a password other than the starting one and does not ask for a change. **Check this with one test person first** (step 6): if a second account appears instead, tell the developer before you add more people.
- A person who never had Add user gets a Taiga account on their first LDAP sign-in. They start as מפתח with no team. An Admin sets the team in **Users & teams** (search by ID).

## What to ask IT for

| Setting | Example (Active Directory) | Notes |
| --- | --- | --- |
| `LDAP_SERVER` | `ldap://dc1.corp.local` | Use `ldaps://...` for TLS on port 636 |
| `LDAP_PORT` | `389` | `636` with `ldaps://` |
| `LDAP_START_TLS` | `False` | `True` to upgrade a port 389 connection to TLS |
| `LDAP_BIND_DN` | `svc-taiga@corp.local` | A read-only service account. AD accepts the UPN form. Full DN works too: `CN=svc-taiga,OU=Service Accounts,DC=corp,DC=local` |
| `LDAP_BIND_PASSWORD` | | The service account password |
| `LDAP_SEARCH_BASE` | `OU=Users,DC=corp,DC=local` | The folder that holds the worker accounts |
| `LDAP_USERNAME_ATTRIBUTE` | `sAMAccountName` | The attribute that holds `p12345`. Active Directory: `sAMAccountName`. OpenLDAP: `uid` |
| `LDAP_EMAIL_ATTRIBUTE` | `mail` | |
| `LDAP_FULL_NAME_ATTRIBUTE` | `displayName` | |
| `LDAP_SEARCH_FILTER_ADDITIONAL` | `(memberOf=CN=Taiga-Users,OU=Groups,DC=corp,DC=local)` | Optional. Only members of this group can sign in |

The username attribute is the one that matters most. Ask IT which attribute holds the `p<ID>` name.

## Steps

### 1. Check the network path

From the PC that runs Taiga:

```powershell
Test-NetConnection dc1.corp.local -Port 389
```

`TcpTestSucceeded : True` means Taiga can reach LDAP.

### 2. Build the Taiga image with LDAP

LDAP needs TaigAYA's Taiga backend image. Build it once on a PC with internet access (it runs `pip install`):

```powershell
docker build --build-arg TAIGA_BACK_IMAGE=taigaio/taiga-back:latest -t taigaya/taiga-back packaging/taiga-back
```

`./build.ps1 -IncludeDocker` puts this image in the offline ZIP.

### 3. Fill in the LDAP settings

In the offline bundle, edit `docker/taiga-ldap.env`. In this repository the template is [packaging/taiga-ldap.env](../packaging/taiga-ldap.env). Example for Active Directory:

```ini
LDAP_ENABLED=True
LDAP_SERVER=ldap://dc1.corp.local
LDAP_PORT=389
LDAP_START_TLS=False
LDAP_BIND_DN=svc-taiga@corp.local
LDAP_BIND_PASSWORD=<service account password>
LDAP_SEARCH_BASE=OU=Users,DC=corp,DC=local
LDAP_SEARCH_FILTER_ADDITIONAL=
LDAP_USERNAME_ATTRIBUTE=sAMAccountName
LDAP_EMAIL_ATTRIBUTE=mail
LDAP_FULL_NAME_ATTRIBUTE=displayName
LDAP_FALLBACK=normal
LDAP_SAVE_LOGIN_PASSWORD=True
LDAP_CONNECT_TIMEOUT=5
```

This file holds a password. Do not commit it, and keep it readable only by the people who run Taiga.

### 4. Turn on LDAP sign-in in TaigAYA

In `taigaya.env`:

```ini
TAIGAYA_LOGIN_TYPE=ldap
```

### 5. Restart

Restart Taiga (`Start-Taiga.cmd`), then TaigAYA (`Start-TaigAYA.cmd`). The sign-in screen now says to use the network account.

### 6. Test with one person

1. Look up the service account and one worker from inside the Taiga container. It uses the settings from step 3, so no password goes on the command line:

   ```powershell
   $back = docker ps --filter 'label=com.docker.compose.service=taiga-back' --format '{{.Names}}' | Select-Object -First 1
   docker exec $back python -c "import os, ldap3; s = ldap3.Server(os.environ['LDAP_SERVER'], port=int(os.environ['LDAP_PORT']), connect_timeout=5); c = ldap3.Connection(s, os.environ['LDAP_BIND_DN'], os.environ['LDAP_BIND_PASSWORD'], auto_bind=True); c.search(os.environ['LDAP_SEARCH_BASE'], '(' + os.environ['LDAP_USERNAME_ATTRIBUTE'] + '=p12345)', attributes=['mail', 'displayName']); print(c.entries)"
   ```

   Replace `p12345` with a real worker. You should see their email and name.
2. Make that worker with **Add user** first (same ID). Then sign in to TaigAYA with their ID and LDAP password. In **People**, they should show once, with the team you gave them.
3. Sign in as `admin` with the local admin password. That proves the backup path works.

## Troubleshooting

| What you see | Likely cause |
| --- | --- |
| "LDAP sign-in is not set up on the Taiga server" | Taiga runs the stock image. Use `taigaya/taiga-back` (step 2) |
| "Wrong ID, username or password" for every worker | Wrong `LDAP_USERNAME_ATTRIBUTE` or `LDAP_SEARCH_BASE`, or the group filter leaves them out. Run the test in step 6 |
| Sign-in hangs about 10 seconds, then works with the local password | Taiga cannot reach LDAP. Check step 1 and the firewall |
| `invalidCredentials` in the step 6 test | Wrong `LDAP_BIND_DN` or `LDAP_BIND_PASSWORD` |
| TLS errors with `ldaps://` | Taiga does not trust the domain's certificate. Ask IT for the CA certificate, or use `ldap://` with `LDAP_START_TLS=True` |
