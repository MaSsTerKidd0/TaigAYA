"""Fixes for taiga-contrib-ldap-auth-ext 0.5."""
import functools
import re
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout


def taiga_username(value):
    # Taiga usernames allow letters, digits, '.', '-' and '_'.
    return re.sub(r'[^\w.-]', '-', value)[:255]


def harden_ldap():
    import ldap3
    from django.conf import settings
    from taiga_contrib_ldap_auth_ext import connector

    timeout = getattr(settings, 'LDAP_CONNECT_TIMEOUT', 5)
    # Fail fast when the LDAP server is unreachable instead of hanging the worker.
    connector.Server = functools.partial(ldap3.Server, connect_timeout=timeout)
    connector.Connection = functools.partial(ldap3.Connection, receive_timeout=timeout)

    original_login = connector.login
    # Covers DNS lookups too, which connect_timeout does not.
    deadline = timeout * 2 + 1
    pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix='taigaya-ldap')

    @functools.wraps(original_login)
    def login(username, password):
        try:
            return pool.submit(original_login, username, password).result(timeout=deadline)
        except FutureTimeout:
            raise connector.LDAPUserLoginError({'error_message': 'LDAP server did not answer in time.'})
        except connector.LDAPConnectionError as error:
            # The plugin only falls back to local accounts on login errors.
            # Treat "LDAP is down" the same way so local sign-in keeps working.
            raise connector.LDAPUserLoginError(error.detail)

    connector.login = login
