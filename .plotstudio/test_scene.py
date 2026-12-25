"""The browser needs original samples, independent of hover downsampling."""
import base64
import unittest
import zlib
import numpy as np
from render import draw_layer, evaluate, plt, preview_palettes

class PreparedScene(unittest.TestCase):
    def setUp(self):
        self.fig,self.ax=plt.subplots()
        self.addCleanup(plt.close,self.fig)

    def test_field_precision_and_mask(self):
        values=np.linspace(-1,1,2*803).reshape(2,803)
        values[0,9]=np.nan
        record,probe={},{}
        layer=dict(kind='map',z='values',extent='[-2,2,0,1]',palette='viridis')
        draw_layer(layer,0,self.ax,lambda k:evaluate(k,dict(values=values)),
                   self.fig,'black',9,probe,record)
        raw=zlib.decompress(base64.b64decode(record['grid']))
        restored=np.frombuffer(raw,dtype='u1').reshape(4,-1).T.copy().view('<f4')
        np.testing.assert_equal(restored.reshape(record['shape']),values.astype('<f4'))
        self.assertLess(len(probe['matrix'][0]),values.shape[1])
        self.assertEqual(len(preview_palettes({'test':record})['viridis']),256)

    def test_curve_after_transformation(self):
        record={}
        draw_layer(dict(kind='line',x='[0,1,2]',y='[-1,2,-3]',transform='absolute',first=2),
                   0,self.ax,lambda k:evaluate(k,{}),self.fig,'black',9,{},record)
        self.assertEqual(record['points'],[[1,2],[2,3]])
        self.assertFalse(preview_palettes({'test':record}))

    def test_contour_geometry_and_boundary(self):
        data=dict(x=np.array([0.,1.,0.]),y=np.array([0.,0.,1.]),
                  z=np.array([0.,1.,0.]),cells=np.array([[0,1,2]]))
        for boundary in (True,False):
            record={}
            layer=dict(kind='contour',x='x',y='y',z='z',cells='cells',
                       levels='[0.5]',boundaryOnly=boundary)
            draw_layer(layer,0,self.ax,lambda k:evaluate(k,data),self.fig,'black',9,{},record)
            paths=record['paths'][0]
            if boundary:
                self.assertEqual(len(paths),3)
            else:
                self.assertEqual(sorted(paths[0]),[[.5,0.],[.5,.5]])

    def test_resolved_label_keeps_local_coordinates(self):
        record={}
        layer=dict(kind='text',x='2',y='3',z='1/3',label='{} K',numberFormat='.2f',
                   _placement=(2,10,20))
        draw_layer(layer,0,self.ax,lambda k:evaluate(k,{}),self.fig,'black',9,{},record)
        self.assertEqual(record,dict(x=2,y=3,label='0.33 K'))
        self.assertEqual(self.ax.texts[-1].get_position(),(14,26))

    def test_repetition_preserves_template_indices(self):
        from render import cases,by_rows
        m=dict(page=[dict(caseTables=dict(samples=[dict(x=1),dict(x=2)]))],
               layers=[dict(id='a',repeatBy='samples',x='{{x}}'),dict(id='b')])
        cases(m)
        self.assertEqual([v['_caseIndex'] for v in m['layers'][:2]],[0,1])
        self.assertEqual([v['_prototype'] for v in m['layers']],[0,0,1])
        m=dict(layers=[dict(id='c',rowSeries='[3,4]'),dict(id='d')])
        by_rows(m,{})
        self.assertEqual([v['_prototype'] for v in m['layers']],[0,0,1])

    def test_cuboid_faces_are_vector_geometry(self):
        record={}
        layer=dict(kind='cuboid',x='0',y='0',z='0',dimensions='[2,2,3]',
                   projection='[1,1,1]',fill='red,green,blue')
        draw_layer(layer,0,self.ax,lambda k:evaluate(k,{}),self.fig,'black',9,{},record)
        self.assertEqual(np.shape(record['faces']),(3,4,2))
        for face,patch in zip(record['faces'],self.ax.patches):
            np.testing.assert_allclose(face,patch.get_xy()[:4])
