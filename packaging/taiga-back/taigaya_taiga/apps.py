from django.apps import AppConfig
from django.conf import settings


def verify_registered_email(sender, user, **kwargs):
    type(user).objects.filter(pk=user.pk).update(verified_email=True)
    user.verified_email = True


class TaigayaConfig(AppConfig):
    name = 'taigaya_taiga'
    verbose_name = 'TaigAYA integration'

    def ready(self):
        if getattr(settings, 'TAIGAYA_TRUST_REGISTERED_EMAILS', False):
            from taiga.auth.signals import user_registered
            user_registered.connect(verify_registered_email, dispatch_uid='taigaya-verify-registered-email')
        if 'taiga_contrib_ldap_auth_ext' in settings.INSTALLED_APPS:
            from .ldap import harden_ldap
            harden_ldap()
