from pathlib import Path
import json, os, tempfile, subprocess, sys, unittest
import numpy as np
from render import evaluate, render, read
class PlotStudioTests(unittest.TestCase):

    def test_drawing_group_and_box(self):
        from render import draw_layer,plt
        fig,ax=plt.subplots()
        self.addCleanup(plt.close,fig)
        layer=dict(kind='rectangle',x='2',y='3',boxWidth=20,boxHeight=10,radius=2,inset=1,align='left',valign='top',textColor='black',label='one\n  two',fontSize=8,_placement=(2,10,20))
        draw_layer(layer,0,ax,float,fig,'black',10,None)
        box=ax.patches[0]
        self.assertEqual((box.get_x(),box.get_y(),box.get_width(),box.get_height()),(14,26,40,20))
        label=ax.texts[0]
        self.assertEqual(label.get_position(),(16,44))
        self.assertEqual(label.get_fontsize(),16)
        self.assertEqual(label.get_text(),'one\n  two')
        with self.assertRaises(ValueError):
            draw_layer(dict(layer,radius=6),0,ax,float,fig,'black',10,None)

    def test_dataset_selection(self):
        from render import dataset
        env=dict(src=dict(u=np.array([3.,4.]),v=np.array([4.,3.])))
        columns=dataset(dict(kind='table',source='src',quantities=[dict(name='field',expression='u+1j*v'),dict(name='mag',expression='abs(field)')]),env)
        np.testing.assert_allclose(columns['mag'],[5,5])
        with self.assertRaises(ValueError):
            dataset(dict(kind='table',source='src',quantities=[dict(name='u',expression='v')]),env)
    def test_mesh_quantity_and_coordinates(self):
        from render import dataset
        src=dict(vertices=[[0,0],[1,0],[0,1]],cells=np.array([[0,1,2]]),values=[300,302,300],tag=[1])
        o=dict(kind='mesh',source='src',nodes='vertices',connectivity='cells',field='values',alias='T',xExpr='x*1000-shift',tags='tag',quantities=[dict(name='delta',expression='T-300')])
        m=dataset(o,dict(src=src,shift=5))
        np.testing.assert_allclose(m['x'],[-5,995,-5])
        np.testing.assert_allclose(m['delta'],[0,2,0])
        src['tag']=[]
        with self.assertRaises(ValueError):dataset(o,dict(src=src,shift=5))
    def test_matrix_crop(self):
        from render import dataset
        data=dataset(dict(kind='matrix',source='src',field='z',rows=2,cols=2,crop='1:2,:'),dict(src=dict(z=[1,2,None,4])))
        np.testing.assert_allclose(data,[[np.nan,4]])

    def test_rms_and_integral(self):
        from render import measure
        env=dict(mesh=dict(cells=np.array([[0,1,2]]),x=np.array([0,1,0]),y=np.array([0,0,1]),tags=np.array([2]),T=np.array([0.,1.,0.])))
        o=dict(dataset='mesh',domain='2',quantity='T',operation='RMS',weighting='Area')
        self.assertAlmostEqual(measure(o,env),np.sqrt(1/6))
        self.assertAlmostEqual(measure(dict(o,operation='Integral'),env),1/6)
        self.assertAlmostEqual(measure(dict(o,operation='Mean'),env),1/3)
        with self.assertRaises(ValueError):measure(dict(o,domain='1'),env)
    def test_curve_coordinates(self):
        from render import point_on_curve
        a=np.array([0.,1.,2.])
        curves=dict(A=[dict(x=a,y=a*2,u=a*10,case=1)],B=[dict(x=a,y=3-a*2,u=a,case=1)])
        o=dict(curveRef='A',otherRef='B',annotation='Direction',startValue=5,endValue=15,caseValue='1')
        np.testing.assert_allclose(point_on_curve(o,curves),[[.5,1],[1.5,3]])
        np.testing.assert_allclose(point_on_curve(dict(o,annotation='Intersection'),curves)[0],[.75,1.5])
        np.testing.assert_allclose(point_on_curve(dict(o,annotation='Maximum'),curves)[0],[2,4])
        with self.assertRaises(ValueError):point_on_curve(dict(o,endValue=30),curves)
    def test_relative_position(self):
        from render import attach
        o=dict(attachTo='panel',anchorPoint='0.5,1',dx=7.2,dy=3.6)
        pos=attach(o,[0,0,.8,.6],dict(width=1,height=1),'text')
        self.assertAlmostEqual(float(pos['x']),.5)
        self.assertAlmostEqual(float(pos['y']),.65)
    def test_project_selection(self):
        from render import source_data
        from unittest.mock import patch
        src=dict(sourceType='Task',project='p',application='a',studyId='s',artifact='data.csv',run='Latest')
        runs=[dict(src,run=k,files=['data.csv'],path=k) for k in ['recent','first']]
        with patch('render.read',side_effect=str):
            self.assertEqual(source_data(src,runs),'recent/data.csv')
            self.assertEqual(source_data(dict(src,run='first'),runs),'first/data.csv')
            with self.assertRaises(ValueError):source_data(dict(src,run='missing'),runs)
    def test_expression(self):
        np.testing.assert_allclose(evaluate("abs(x+1j*y)**2",dict(x=np.array([3]),y=4)),[25])
        with self.assertRaises(Exception):evaluate("x.__class__",dict(x=1))
        with self.assertRaises(ValueError):read('/etc/hosts')
    def test_render(self):
        m=dict(page=[dict(width=6,height=4,dpi=100,fontSize=8,ink='#123456',filename='test',trim=True)],sources=[],variables=[],panels=[dict(symbol='p',rect='[.1,.1,.7,.7]')],layers=[])
        def add(kind,**opts):
            m['layers'].append(dict(name=kind,kind=kind,panel='p',**opts))
        for kind in ['line','step','bars','points','area','error']:
            add(kind,x='[0,1,2,3]',y='[1,2,1,3]',z='[0,0,0,0]',first=2,last=3)
        add('histogram',x='[1,2,2]')
        add('line',x='[0,1,0,1]',y='[2,1,3,2]',sweep='array([0,0,1,1])',label='{}',transform='minimum')
        add('cuboid',x='0',y='0',z='0',dimensions='[1,1,1]')
        add('map',z='[[0,1],[2,3]]',extent='[0,1,0,1]')
        for kind in ['field','contour']:
            add(kind,x='[0,1,0]',y='[0,0,1]',cells='[[0,1,2]]',z='array([0,1,1])',levels='[.2,.5]',extent='[0,1,0,1]',samples='[50,50]')
        add('vertical',x='[0,1]',y='[0,1]')
        add('circle',x='1',y='1',z='1')
        add('polygon',x='[0,1,0]',y='[0,0,1]')
        add('arrow',x='[0,1]',y='[0,1]')
        add('text',x='0',y='0',label='{}',z='10')
        before=Path.cwd()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                os.chdir(tmp)
                p=render(m,'preview')
                self.assertFalse(list(Path('.').glob('*.txt')))
                for fmt in ('svg','png','pdf'):
                    render(m,fmt)
                    self.assertGreater(Path('test.'+fmt).stat().st_size,1000)
                self.assertEqual(len(p['links']),len(m['layers']))
                self.assertIn('psL7s1',p['svg'])
        finally:os.chdir(before)
if __name__=='__main__':unittest.main()
