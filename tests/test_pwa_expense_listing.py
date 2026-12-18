import ast
import re
from datetime import date
from pathlib import Path
from urllib.parse import urlencode

tree = ast.parse((Path(__file__).parents[1] / "pwa_api.py").read_text(encoding="utf-8"))
node = next(x for x in tree.body if isinstance(x, ast.FunctionDef) and x.name == "november_expense_invoices")
node.returns = None
for arg in node.args.args:
    arg.annotation = None

class HTTPException(Exception):
    pass
class Response:
    def raise_for_status(self):
        pass
    def json(self):
        return [{"name": "12345678-1234-4234-8234-123456789abc--device__template_12345678-1234-4234-8234-123456789abc__invoice.pdf"}]
class Requests:
    RequestException = Exception
    @staticmethod
    def post(*args, **kwargs):
        return Response()
scope = {"re": re, "requests": Requests, "HTTPException": HTTPException, "urlencode": urlencode,
         "load_setting": lambda _: "https://db.invalid", "supabase_headers": lambda: {}}
exec(compile(ast.fix_missing_locations(ast.Module(body=[node], type_ignores=[])), "pwa", "exec"), scope)
result = scope["november_expense_invoices"]("7644", date(2026, 12, 1))
assert len(result) == 1 and result[0]["type"] == "device" and result[0]["name"] == "invoice.pdf"
assert "month=2026-12" in result[0]["downloadUrl"]
print("PWA expense invoice type, display name and month: OK")
