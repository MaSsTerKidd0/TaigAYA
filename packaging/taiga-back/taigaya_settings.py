

# --- TaigAYA settings (appended to settings/config.py) ------------------------
INSTALLED_APPS += ['taigaya_taiga']

# Accounts TaigAYA creates through /auth/register skip email verification, so
# Team Leads can add project members without a mail server.
TAIGAYA_TRUST_REGISTERED_EMAILS = os.getenv('TAIGAYA_TRUST_REGISTERED_EMAILS', 'True') == 'True'

# LDAP sign-in (taiga-contrib-ldap-auth-ext). Off unless LDAP_ENABLED=True.
# With LDAP_FALLBACK=normal, local Taiga accounts still sign in, and LDAP users
# keep working from their saved password when LDAP is down.
if os.getenv('LDAP_ENABLED', 'False') == 'True':
    INSTALLED_APPS += ['taiga_contrib_ldap_auth_ext']
    LDAP_SERVER = os.getenv('LDAP_SERVER', 'ldap://localhost')
    LDAP_PORT = int(os.getenv('LDAP_PORT', '389'))
    LDAP_START_TLS = os.getenv('LDAP_START_TLS', 'False') == 'True'
    LDAP_TLS_CERTS = os.getenv('LDAP_TLS_CERTS', '')
    LDAP_BIND_DN = os.getenv('LDAP_BIND_DN', '')
    LDAP_BIND_PASSWORD = os.getenv('LDAP_BIND_PASSWORD', '')
    LDAP_SEARCH_BASE = os.getenv('LDAP_SEARCH_BASE', '')
    LDAP_SEARCH_FILTER_ADDITIONAL = os.getenv('LDAP_SEARCH_FILTER_ADDITIONAL', '')
    LDAP_USERNAME_ATTRIBUTE = os.getenv('LDAP_USERNAME_ATTRIBUTE', 'uid')
    LDAP_EMAIL_ATTRIBUTE = os.getenv('LDAP_EMAIL_ATTRIBUTE', 'mail')
    LDAP_FULL_NAME_ATTRIBUTE = os.getenv('LDAP_FULL_NAME_ATTRIBUTE', 'displayName')
    LDAP_FALLBACK = os.getenv('LDAP_FALLBACK', 'normal')
    LDAP_SAVE_LOGIN_PASSWORD = os.getenv('LDAP_SAVE_LOGIN_PASSWORD', 'True') == 'True'
    LDAP_CONNECT_TIMEOUT = int(os.getenv('LDAP_CONNECT_TIMEOUT', '5'))
    # The plugin's default (slugify_uniquely) crashes; keep the LDAP uid as the Taiga username.
    from taigaya_taiga.ldap import taiga_username as LDAP_MAP_USERNAME_TO_UID
