import unittest
import numpy as np
from render import dataset,measure,thumbnail

class SelectionTests(unittest.TestCase):
    def test_rows(self):
        data={'f':np.arange(6.),'a':np.arange(6.)*2}
        o=dict(kind='selection',source='data',quantity='a',condition='f>1',rowsExpr='[1,3]')
        out=dataset(o,dict(data=data))
        np.testing.assert_equal(out['selected'],[4,8])
        with self.assertRaises(ValueError):dataset(dict(o,rowsExpr='[0]'),dict(data=data))

    def test_mesh(self):
        data=dict(cells=np.array([[0,1,2],[1,3,2]]),tags=np.array([1,2]),x=np.array([0,1,0,1]),y=np.array([0,0,1,1]),T=np.arange(4.))
        o=dict(kind='selection',source='mesh',quantity='T',domain='2')
        out=dataset(o,dict(mesh=data))
        self.assertEqual(measure(dict(dataset='a',quantity='selected',operation='Mean',weighting='Area'),dict(a=out)),2)
        image=thumbnail(dict(kind='mesh',source='mesh',previewField='T',tags='tags'),data,dict(mesh=data))
        import base64
        self.assertEqual(set(base64.b64decode(image['hits'])),{0,1,2})

    def test_matrix(self):
        out=dataset(dict(kind='selection',source='z',crop=':2,1:3'),dict(z=np.arange(9).reshape(3,3)))
        np.testing.assert_equal(out,[[1,2],[4,5]])

class DatasetViewerTests(unittest.TestCase):
    def test_only_resolve_used_sources_and_apply_filter(self):
        from unittest.mock import patch
        from render import resolve_table
        m=dict(sources=[dict(symbol='raw'),dict(symbol='unused')],
               variables=[dict(symbol='factor',expression='1000')],
               datasets=[dict(kind='table',symbol='scaled',source='raw',
                              quantities=[dict(name='kHz',expression='frequency/factor')]),
                         dict(kind='derived',symbol='filtered',source='scaled',
                              recipe='Filter',arguments={'Condition':'kHz>1'})])
        with patch('render.source_data',return_value={'frequency':np.array([500,2000,3000])}) as read:
            result=resolve_table(m,'filtered')
            read.assert_called_once_with(m['sources'][0],None)
            np.testing.assert_equal(result['kHz'],[2,3])
            np.testing.assert_equal(result['frequency'],[2000,3000])

    def test_dataset_in_memory(self):
        from unittest.mock import patch
        from render import dataset_table
        m=dict(sources=[dict(symbol='raw')],datasets=[dict(id='a',kind='table',symbol='curve',source='raw',
               quantities=[dict(name='scaled',expression='x*2')])])
        with patch('render.prepare',return_value=m),patch('render.source_data',return_value={'x':np.arange(3)}),patch('render.tempfile.NamedTemporaryFile',side_effect=AssertionError):
            self.assertEqual(dataset_table(m,'a')['Data']['scaled'],[0,2,4])

    def test_table_safe_numbers(self):
        from render import table_values
        data=dict(z=np.array([1+2j]),f=np.array([np.nan,np.inf]),ids=np.array([2**60]))
        self.assertEqual(table_values(data),dict(z=['(1+2j)'],f=['nan','inf'],ids=[str(2**60)]))

    def test_circular_dataset(self):
        from render import resolve_table
        m=dict(datasets=[dict(kind='table',symbol='a',source='b'),dict(kind='table',symbol='b',source='a')])
        with self.assertRaisesRegex(ValueError,'Circular dependency'):
            resolve_table(m,'a')
