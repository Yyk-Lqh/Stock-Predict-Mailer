"""Search presentation: version slots, expiry marks and echoed filters."""
from __future__ import annotations

import base64
import io
import json
import tempfile
import threading
import unittest
import zipfile
from pathlib import Path
from unittest.mock import AsyncMock, patch

import httpx
from cryptography.fernet import Fernet

from stock_predict_mailer.agent_service.contracts import ServiceError
from stock_predict_mailer.control.memory import Memory
from stock_predict_mailer.control.server import make_server
from stock_predict_mailer.control.store import Store
from stock_predict_mailer.private_knowledge.service import Knowledge

META = {"document_date": "2026-10-01", "available_date": "2026-10-01"}


class Fixture:
    def __init__(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.store = Store(self.root, Fernet.generate_key())
        self.memory = Memory(self.store)
        self.owner = self.memory.create_owner()["owner"]
        self.kb = Knowledge(self.store)

    def ready(self, name, raw, metadata=None, logical=None):
        doc = self.kb.upload(self.owner, name, raw, metadata or META, logical)
        result = self.kb.process_one()
        if result is None or result["status"] != "ready":
            raise AssertionError(result)
        return doc["id"]

    def close(self):
        self.tmp.cleanup()


class SearchGroupingTests(unittest.TestCase):
    def setUp(self):
        self.f = Fixture()
        self.addCleanup(self.f.close)
        self.kb, self.owner = self.f.kb, self.f.owner

    def test_general_retrieval_filters_and_keeps_stock_rules_optional(self):
        manual = self.f.ready('调试指南.md', b'ZX-42 deployment rollback reference',
                              metadata={**META, 'topics': ['运维']})
        self.f.ready('课程.txt', b'ZX-42 deployment rollback training', metadata={**META, 'topics': ['运维']})
        self.f.ready('考题.md', b'ZX-42 deployment rollback practice', metadata={**META, 'topics': ['课程']})
        self.f.ready('未来.md', b'ZX-42 deployment rollback future',
                     metadata={'available_date': '2026-12-01', 'topics': ['运维']})
        other = self.f.memory.create_owner()['owner']
        self.kb.upload(other, '隔离.md', b'ZX-42 deployment rollback secret', {**META, 'topics': ['运维']})
        self.assertEqual(self.kb.process_one()['status'], 'ready')
        args = {"preset": "general", "document_format": "md", "topic": "运维", "as_of": "2026-11-01"}
        result = self.kb.search(self.owner, 'ZX-42 deployment rollback', **args)
        self.assertEqual(result['preset'], 'general')
        self.assertEqual([item['document_id'] for item in result['results']], [manual])
        self.assertEqual(result['results'][0]['document_format'], 'md')
        self.assertEqual(self.kb.search(self.owner, '营收', preset='general')['aliases'], [])
        self.assertTrue(self.kb.search(self.owner, '营收', preset='stock')['aliases'])

    def test_general_auto_requires_text_evidence_and_keeps_atomic_queries(self):
        pdf_text = self.f.ready('文字资料.txt', '使用紧 急 回 滚方案。磷。'.encode())
        code = self.f.ready('标识.txt', b'Manual for the plant ZX-42.')
        self.f.ready('噪声.txt', '惊险但以往没回到原产线。'.encode())

        def lexical(query):
            return self.kb.search(self.owner, query, preset='general', retrieval='auto')['results']

        self.assertEqual([item['document_id'] for item in lexical('紧急回滚')], [pdf_text])
        self.assertEqual([item['document_id'] for item in lexical('磷')], [pdf_text])
        self.assertEqual([item['document_id'] for item in lexical('ZX-42')], [code])
        self.assertEqual(lexical('木星的轨道有多大？'), [])
        self.assertEqual(lexical('What is the capital of Ecuador?'), [])
        self.assertTrue(self.kb.search(self.owner, 'What is the capital of Ecuador?', preset='general', retrieval='lexical')['results'])

    def test_general_auto_separates_a_known_company_from_the_topic(self):
        focal = {**META, 'companies': ['松衡电子']}
        issuer = self.f.ready('业务.txt', '新增封装产线后扩大生产规模。'.encode(), focal)
        other = self.f.ready('派息.txt', '嘉禾纺织通过现金分红方案。'.encode(), {**META, 'companies': ['嘉禾纺织']})
        kwargs = {'preset': 'general', 'retrieval': 'auto'}
        values = self.kb.search(self.owner, '松衡电子的封装产线', **kwargs)
        self.assertEqual([item['document_id'] for item in values['results']], [issuer])
        self.assertTrue(any('松衡电子' in line for line in values['warnings']))
        self.assertEqual(self.kb.search(self.owner, '松衡电子的现金分红', **kwargs)['results'], [])
        comparison = self.kb.search(self.owner, '对比松衡电子和嘉禾纺织的现金分红', **kwargs)
        self.assertIn(other, [item['document_id'] for item in comparison['results']])

    def test_general_focus_cannot_come_from_out_of_scope_documents(self):
        self.f.ready('业务.txt', '新建封装产线。'.encode(), {**META, 'companies': ['松衡电子']}, logical='私有/封装')
        other = self.f.ready('派息.txt', '嘉禾纺织通过现金分红方案。'.encode(), logical='公开/派息')
        result = self.kb.search(self.owner, '松衡电子的现金分红', domains=['公开'], preset='general', retrieval='auto')
        self.assertEqual([item['document_id'] for item in result['results']], [other])
        self.assertFalse(any('松衡电子' in line for line in result['warnings']))

    def test_general_focus_checks_the_segment_in_multi_company_documents(self):
        data = '松衡电子新建封装产线。\n嘉禾纺织实施现金分红。'.encode()
        doc = self.f.ready('多家公司.txt', data, {**META, 'companies': ['松衡电子', '嘉禾纺织']})
        options = {'preset': 'general'}
        self.assertEqual(self.kb.search(self.owner, '松衡电子的现金分红', **options)['results'], [])
        matches = self.kb.search(self.owner, '嘉禾纺织的现金分红', **options)['results']
        self.assertEqual([item['document_id'] for item in matches], [doc])
        self.assertIn('嘉禾纺织', matches[0]['text'])

    def test_general_formats_are_indexed_and_cite_original_positions(self):
        def find(query, file_format):
            return self.kb.search(self.owner, query, preset='general', document_format=file_format, retrieval='lexical')['results']

        html = b'<head><title>MetadataOnly</title></head>\n<h1>Deployment</h1>\n<p>Rollback uses a saved <em>snapshot</em>.</p>\n<script>ScriptOnly</script>'
        self.f.ready('项目手册.htm', html)
        excerpt = find('saved snapshot', 'html')[0]
        self.assertEqual(excerpt['heading'], 'Deployment')
        self.assertEqual(excerpt['location']['line'], 3)
        self.assertFalse(find('ScriptOnly', 'html'))
        self.assertFalse(find('MetadataOnly', 'html'))
        self.assertEqual(find('Deployment', 'html')[1]['heading'], 'Deployment')

        self.f.ready('操作清单.tsv', b'Key\tAction\nR-10\tRollbackSnapshot\n')
        table = find('RollbackSnapshot', 'tsv')[0]
        self.assertEqual((table['fields']['Key'], table['location']['row']), ('R-10', 2))

        stream = io.BytesIO()
        with zipfile.ZipFile(stream, 'w') as archive:
            archive.writestr('ppt/presentation.xml', '''
                <p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                    xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
                    <p:sldIdLst><p:sldId r:id="third"/><p:sldId r:id="first"/></p:sldIdLst>
                </p:presentation>''')
            archive.writestr('ppt/_rels/presentation.xml.rels', '''
                <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
                    <Relationship Id="first" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
                    <Relationship Id="third" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide3.xml"/>
                </Relationships>''')
            for n, label in ((1, 'SecondTopic'), (3, 'OpeningTopic')):
                archive.writestr(f'ppt/slides/slide{n}.xml', f'''
                    <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                        xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
                        <a:p><a:r><a:t>{label}</a:t></a:r></a:p></p:sld>''')
        self.f.ready('培训课件.pptx', stream.getvalue())
        for query, position in (('OpeningTopic', 1), ('SecondTopic', 2)):
            hit = find(query, 'pptx')[0]
            self.assertEqual(hit['location']['slide'], position)
            self.assertEqual(self.kb.citation(self.owner, hit['citation_id'])['chunk']['location'], hit['location'])

    def test_one_long_document_does_not_crowd_out_others(self):
        long_id = self.f.ready('长报告.md', '\n'.join(f'供应链风险第{n}条：客户集中度上升' for n in range(6)).encode())
        short_id = self.f.ready('短报告.md', '供应链风险提示：单一客户占比过高'.encode(), logical='其他资料')
        found = self.kb.search(self.owner, '供应链风险', limit=2)
        # 每份资料先占一个名额，否则一份多切片资料会把另一个来源整个挤掉。
        self.assertEqual(len(found['results']), 2)
        self.assertEqual({item['logical'] for item in found['results']}, {'长报告.md', '其他资料'})
        self.assertEqual({item['document_id'] for item in found['results']}, {long_id, short_id})
        self.assertEqual(found['logical_total'], 2)
        group = next(g for g in found['groups'] if g['logical'] == '长报告.md')
        self.assertEqual((group['hits'], group['shown']), (6, 1))
        self.assertEqual(group['document_date'], '2026-10-01')

    def test_grouping_keeps_score_order_within_a_version(self):
        self.f.ready('多段.md', '\n'.join(f'营业收入 {n} 亿元，供应链稳定' for n in range(4)).encode())
        found = self.kb.search(self.owner, '营业收入', limit=3)
        scores = [item['score'] for item in found['results']]
        self.assertEqual(scores, sorted(scores, reverse=True))
        self.assertEqual(len({item['logical'] for item in found['results']}), 1)

    def test_hidden_versions_are_counted_not_silently_dropped(self):
        for name in ('甲.md', '乙.md', '丙.md'):
            self.f.ready(name, f'{name} 供应链 风险 提示'.encode())
        found = self.kb.search(self.owner, '供应链', limit=2)
        self.assertEqual((len(found['groups']), found['logical_total']), (2, 3))
        self.assertTrue(all(group['shown'] for group in found['groups']))

    def test_expired_document_is_marked_but_kept(self):
        self.f.ready('季报.md', '营业收入 12 亿元'.encode(),
                     {**META, 'valid_to': '2026-10-05'})
        after = self.kb.search(self.owner, '营业收入', as_of='2026-11-01')
        item, group = after['results'][0], after['groups'][0]
        self.assertTrue(item['expired'])
        self.assertTrue(group['expired'])
        self.assertEqual((group['valid_to'], group['document_date']), ('2026-10-05', '2026-10-01'))
        self.assertIn('资料已过有效期，仅作历史参考', item['warnings'])
        before = self.kb.search(self.owner, '营业收入', as_of='2026-10-03')
        self.assertFalse(before['results'][0]['expired'])
        self.assertFalse(before['groups'][0]['expired'])

    def test_table_columns_are_not_mistaken_for_conflicting_sources(self):
        # 表格行按行切片后，同一字段（本期）每行一个取值；那是数值列，不是来源冲突。
        self.f.ready('甲.csv', '项目,本期\n营业收入,1236.45\n净利润,402.18\n'.encode(), logical='财报/甲公司/2026Q3')
        self.assertEqual(self.kb.answer(self.owner, '本期')['conflicts'], [])
        self.f.ready('乙.csv', '项目,本期\n营业收入,2468.31\n'.encode(), logical='财报/乙公司/2026Q3')
        self.assertEqual(self.kb.answer(self.owner, '本期')['conflicts'], [])
        self.f.ready('丙.csv', '项目,本期\n营业收入,2500.00\n'.encode(), logical='财报/丙公司/2026Q3')
        self.assertEqual([item['field'] for item in self.kb.answer(self.owner, '本期')['conflicts']], ['本期'])

    def test_same_field_is_compared_within_one_subject_only(self):
        self.f.ready('甲.csv', '项目,本期\n营业收入,12\n'.encode(),
                     {**META, 'companies': ['甲银行']}, logical='财报/甲/2026Q3')
        self.f.ready('乙.csv', '项目,本期\n营业收入,13\n'.encode(),
                     {**META, 'companies': ['乙银行']}, logical='财报/乙/2026Q3')
        # 两家银行的「本期营业收入」本来就不该相等，这不是来源冲突。
        self.assertEqual(self.kb.answer(self.owner, '营业收入')['conflicts'], [])
        self.f.ready('丙.csv', '项目,本期\n营业收入,14\n'.encode(),
                     {**META, 'companies': ['甲银行']}, logical='财报/丙/2026Q3')
        conflict = next(item for item in self.kb.answer(self.owner, '营业收入')['conflicts'] if item['field'] == '本期')
        self.assertEqual({source['value'] for source in conflict['sources']}, {'12', '14'})

    def test_filters_are_echoed_for_the_console(self):
        self.f.ready('公告.md', '营业收入 12 亿元'.encode())
        found = self.kb.search(self.owner, '营业收入', as_of='2026-11-01', start_date='2026-10-01', limit=5)
        self.assertEqual((found['as_of'], found['start_date'], found['limit']), ('2026-11-01', '2026-10-01', 5))
        self.assertEqual(self.kb.search(self.owner, '营业收入', start_date='2026-10-02')['results'], [])
        self.assertEqual(self.kb.search(self.owner, '营业收入', start_date='2026-10-02')['groups'], [])

    def test_empty_result_still_reports_scope(self):
        found = self.kb.search(self.owner, '不存在的关键词')
        self.assertEqual((found['results'], found['groups'], found['logical_total']), ([], [], 0))

    def test_domain_scope_filters_before_ranking(self):
        self.f.ready('回购.md', '供应链 风险 提示'.encode(), logical='公告/甲公司/回购')
        self.f.ready('跟踪.md', '供应链 风险 提示'.encode(), logical='研报/中金/跟踪')
        allowed = self.kb.search(self.owner, '供应链风险', domains=['研报'])
        self.assertEqual({item['logical'] for item in allowed['results']}, {'研报/中金/跟踪'})
        self.assertEqual((allowed['domains'], allowed['logical_total']), (['研报'], 1))
        # 空列表表示什么都不许读，与「不限制」必须区分开。
        self.assertEqual(self.kb.search(self.owner, '供应链风险', domains=[])['results'], [])
        self.assertIsNone(self.kb.search(self.owner, '供应链风险')['domains'])
        with self.assertRaises(ServiceError):
            self.kb.search(self.owner, '供应链风险', domains='研报')


class AnswerRouteTests(unittest.TestCase):
    """The answer pane reads fields, not the joined text; keep that contract explicit."""

    def test_rag_calls_model_only_for_authorized_evidence_and_validates_citations(self):
        with tempfile.TemporaryDirectory() as tmp:
            server = make_server(Path(tmp), 0, Fernet.generate_key())
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                engine = server.engine
                owner = engine.memory.local_knowledge_owner()
                other = engine.memory.create_owner()["owner"]
                model = engine.store.put("models", {"name": "RAG Mock", "provider": "mock"})
                doc = engine.knowledge.upload(owner, "库存.txt", "晶圆库存为12片。".encode(), META)
                engine.knowledge.upload(owner, "未来.txt", "晶圆库存为20片。".encode(),
                                        {**META, "available_date": "2026-11-01"})
                engine.knowledge.upload(other, "私有.txt", "晶圆库存为99片。".encode(), META)
                for _ in range(3):
                    engine.knowledge.process_one()
                with httpx.Client(base_url=f"http://127.0.0.1:{server.server_port}", trust_env=False) as client:
                    client.get("/")
                    client.headers["X-CSRF-Token"] = client.get("/api/session").json()["csrf_token"]
                    path = "/api/knowledge/rag"
                    query = {"query": "晶圆库存", "model_id": model["id"], "as_of": "2026-10-31"}
                    generate = AsyncMock(return_value={"sections": [{"text": "资料记录晶圆库存为12片。", "sources": ["S1"]}]})
                    with patch.object(engine.models, "workflow_generate", generate):
                        self.assertEqual(client.post(path, json=query).status_code, 400)
                        generate.assert_not_awaited()
                        query["send_to_model"] = True
                        empty = client.post(path, json={**query, "as_of": "2026-09-30"}).json()
                        self.assertEqual(empty["rag"]["status"], "insufficient")
                        generate.assert_not_awaited()
                        answered = client.post(path, json=query).json()
                        cid = f"{doc['id']}:0"
                        self.assertEqual(answered["rag"]["sections"][0]["citation_ids"], [cid])
                        sent = generate.await_args.kwargs["context"]
                        self.assertEqual(list(sent), ["S1"])
                        self.assertIn("12片", sent["S1"]["text"])
                        generate.return_value = {"sections": [{"text": "未知来源", "sources": ["S2"]}]}
                        rejected = client.post(path, json=query).json()
                        self.assertEqual(rejected["rag"]["code"], "INVALID_RAG_CITATION")
                        self.assertEqual([item["citation_id"] for item in rejected["results"]], [cid])
            finally:
                server.shutdown()
                server.server_close()
                thread.join()

    def test_answer_route_returns_structured_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            server = make_server(Path(tmp), 0, Fernet.generate_key())
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                with httpx.Client(base_url=f'http://127.0.0.1:{server.server_port}', timeout=30, trust_env=False) as client:
                    client.get('/')
                    client.headers['X-CSRF-Token'] = client.get('/api/session').json()['csrf_token']
                    client.headers['X-Memory-Key'] = client.post('/api/memory/access', json={}).json()['key']
                    rows = [{'subject': '甲公司', 'predicate': '供应商', 'object': '乙公司',
                             'valid_from': '2026-01-01', 'valid_to': '2026-12-31'}]
                    for name, body in (('关系.json', json.dumps(rows, ensure_ascii=False)),
                                       ('事件.txt', '乙公司发生停产事件，交期可能延长。')):
                        client.post('/api/knowledge/documents', json={'filename': name,
                            'data': base64.b64encode(body.encode()).decode(), 'metadata': META})
                    self.assertEqual(server.engine.knowledge.process_one()['status'], 'ready')
                    self.assertEqual(server.engine.knowledge.process_one()['status'], 'ready')
                    data = client.post('/api/knowledge/answer',
                                       json={'query': '甲公司供应链风险', 'limit': 4, 'as_of': '2026-11-01'}).json()
                    self.assertEqual(data['mode'], 'evidence_extract')
                    # 查询侧的两层加工（别名、锚定）必须活着穿过接口，控制台才有东西回显。
                    self.assertEqual(data['aliases'], [])
                    self.assertEqual(data['anchors'], [])
                    self.assertTrue(data['results'] and data['relations'] and data['inferences'])
                    self.assertTrue(all({'text', 'evidence_ids', 'kind'} <= set(item) for item in data['inferences']))
                    self.assertTrue(all({'doc', 'chunk', 'subject', 'predicate', 'object'} <= set(item) for item in data['relations']))
                    self.assertTrue(data['answer'])
                    self.assertTrue(data['warnings'])
                    plain = client.post('/api/knowledge/search',
                                        json={'query': '甲公司供应链风险', 'as_of': '2026-11-01'}).json()
                    self.assertEqual(plain['preset'], 'general')
                    self.assertEqual(plain['relations'], [])
                    summary = client.post('/api/knowledge/answer',
                                          json={'query': '甲公司供应链风险', 'preset': 'general', 'as_of': '2026-11-01'}).json()
                    self.assertTrue(summary['results'])
                    self.assertEqual(summary['inferences'], [])
                    self.assertEqual(summary['conflicts'], [])
                    self.assertEqual(client.post('/api/knowledge/answer', json={'query': ''}).status_code, 400)
                    self.assertEqual(client.post('/api/knowledge/answer', json={'query': '甲公司', 'limit': 0}).status_code, 400)
            finally:
                server.shutdown()
                server.server_close()


if __name__ == '__main__':
    unittest.main()
