import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from scripts.shared_courier_hub_session import publish


class SharedSessionTests(unittest.TestCase):
    def run_publish(self, old, new):
        response = Mock(status_code=200)
        response.json.return_value = old
        uploaded = Mock(ok=True)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'session.json'
            path.write_text(json.dumps({'headers': new}), encoding='utf-8')
            with patch('scripts.shared_courier_hub_session.storage_request', side_effect=[response, uploaded]) as request:
                publish(path)
        return request

    def test_unchanged_session_is_not_uploaded(self):
        headers = {'Authorization': 'same'}
        request = self.run_publish({'headers': headers}, headers)
        self.assertEqual(request.call_count, 1)

    def test_changed_session_is_uploaded_with_previous_backup(self):
        request = self.run_publish({'headers': {'Authorization': 'old'}}, {'Authorization': 'new'})
        self.assertEqual(request.call_count, 2)
        self.assertEqual(request.call_args.kwargs['json'], {
            'headers': {'Authorization': 'new'}, 'backupHeaders': {'Authorization': 'old'},
        })


if __name__ == '__main__':
    unittest.main()
