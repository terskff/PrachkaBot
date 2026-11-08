import importlib.util
from pathlib import Path
import unittest

spec=importlib.util.spec_from_file_location('sender',Path(__file__).resolve().parent.parent/'scripts/notifications-sender.py')
sender=importlib.util.module_from_spec(spec)
spec.loader.exec_module(sender)

class NotificationSenderTests(unittest.TestCase):
    def test_success_and_empty_queue(self):
        calls=[]
        def request(url,body,*args,**kwargs):
            calls.append((url,body))
            if url.endswith('/claim'): return {'ok':True,'job':{'id':'1','claim_id':'lease','user_id':'99','text':'Проверка'}}
            return {'ok':True}
        self.assertTrue(sender.deliver_one('http://localhost:8787/api/notifications','fake','fake',request))
        self.assertEqual(calls[1][1]['text'],'Проверка')
        self.assertTrue(calls[2][1]['ok'])
        self.assertFalse(sender.deliver_one('http://localhost:8787/api/notifications','fake','fake',lambda *a,**k:{'ok':True,'job':None}))

    def test_retry_and_blocked_result_sent_back_to_d1(self):
        for code,retry in [(429,30),(403,0),(0,0)]:
            completed=[]
            def request(url,body,*args,**kwargs):
                if url.endswith('/claim'): return {'ok':True,'job':{'id':'1','claim_id':'lease','user_id':'99','text':'Проверка'}}
                if '/sendMessage' in url: raise sender.transport.ApiError('http',code,retry)
                completed.append(body)
                return {'ok':True}
            self.assertTrue(sender.deliver_one('http://localhost:8787/api/notifications','fake','fake',request))
            self.assertEqual(completed[0]['code'],code or 'network')
            self.assertEqual(completed[0]['retry_after'],retry)

if __name__=='__main__':unittest.main()
