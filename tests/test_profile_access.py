import ast
import unittest
from pathlib import Path
from types import SimpleNamespace

SOURCE = Path(__file__).resolve().parents[1].joinpath('pwa_api.py').read_text(encoding='utf-8')

class Denied(Exception):
    def __init__(self, status_code, detail):
        self.status_code, self.detail = status_code, detail

def load(name, namespace):
    node = next(node for node in ast.parse(SOURCE).body if isinstance(node, ast.FunctionDef) and node.name == name)
    node.decorator_list = []
    exec(compile(ast.Module(body=[node], type_ignores=[]), 'pwa_api.py', 'exec'), namespace)
    return namespace[name]

class ProfileAccessTests(unittest.TestCase):
    def setUp(self):
        self.rows = [{'hub_profile_active': True}]
        self.ns = {'Any': object, 'HTTPException': Denied, 'user_courier_id': lambda u: str(u.get('courierId', '')),
                   'supabase_rest': lambda *args, **kwargs: self.rows}
        self.check = load('require_active_courier_profile', self.ns)

    def test_existing_session_is_checked_and_reactivation_restores_access(self):
        self.ns.update(read_session=lambda _: {'courierId': '7644'}, require_active_courier_profile=self.check)
        require_user = load('require_user', self.ns)
        self.assertEqual(require_user('session')['courierId'], '7644')
        self.rows = [{'hub_profile_active': False}]
        with self.assertRaises(Denied) as error: require_user('session')
        self.assertEqual(error.exception.status_code, 403)
        self.rows = [{'hub_profile_active': True}]
        self.assertEqual(require_user('session')['courierId'], '7644')

    def test_database_failure_does_not_allow_access(self):
        def fail(*args, **kwargs): raise TimeoutError()
        self.ns['supabase_rest'] = fail
        with self.assertRaises(Denied) as error: self.check({'courierId': '7644'})
        self.assertEqual(error.exception.status_code, 503)

    def test_inactive_login_does_not_create_cookie(self):
        self.rows = [{'hub_profile_active': False}]
        self.ns.update(LoginRequest=object, Request=object, Response=object,
                       authenticate=lambda *args: {'courierId': '7644'},
                       require_active_courier_profile=self.check,
                       create_session=lambda user: self.fail('Inactive user received a session'))
        login = load('login', self.ns)
        with self.assertRaises(Denied) as error:
            login(SimpleNamespace(username='x', password='y'), None, None)
        self.assertEqual(error.exception.status_code, 403)

if __name__ == '__main__': unittest.main()
