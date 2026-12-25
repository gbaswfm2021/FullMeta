import unittest, tempfile, os, json
from pathlib import Path
from unittest.mock import patch
import numpy as np
from render import render, evaluate, draw_layer, plt, object_box

class Scientific(unittest.TestCase):
    def preview(self, layers):
        m=dict(page=[dict(filename='check',width=6,height=4,dpi=150,fontSize=9,ink='black')],
               panels=[dict(symbol='plot',rect='[.1,.1,.8,.8]')],sources=[],datasets=[],variables=[],styles=[],decorations=[],
               layers=[dict(panel='plot',name='layer',id=str(i),color='black',width=1,**l) for i,l in enumerate(layers)])
        with tempfile.TemporaryDirectory() as folder,patch('render.run_catalog',return_value=[]),patch('render.components',return_value=[]):
            prev=os.getcwd()
            try:
                os.chdir(folder)
                return render(m,'preview')['svg']
            finally:os.chdir(prev);plt.close('all')

    def test_marks(self):
        line=dict(kind='line',x='[0,1,0,1]',y='[1,2,2,4]',sweep='[0,0,1,1]',coordinate='[0,1,0,1]')
        marks=[dict(kind='callout',curveRef='0',caseValue='Maximum',annotation=k,startValue=.5,numberFormat='.1f') for k in ['First','Last','Projection','Case trajectories','Complex coordinates','Maximum']]
        svg=self.preview([line,*marks,dict(kind='horizontal',spanAxis=True,y='0',style='--'),dict(kind='area',spanAxis=True,x='[0,.5]',fill='grey')])
        for i in range(9):self.assertIn('psL'+str(i)+'s0',svg)

    def test_drawing(self):
        box=dict(kind='rectangle',x='0',y='0',radius=0,boxWidth=1,boxHeight=2,inset=.1,align='center',valign='center',textColor='black',fill='white')
        svg=self.preview([dict(box,monospace=True,label='a = b'),dict(box,relativeBox='0',fill='none')])
        self.assertIn('DejaVuSansMono',svg)
        self.assertIn('psL1',svg)

    def test_mesh_edge(self):
        f,a=plt.subplots();self.addCleanup(plt.close,f)
        draw_layer(dict(kind='contour',x='[0,1,1,0]',y='[0,0,1,1]',z='[0,1,2,3]',cells='[[0,1,2],[2,3,0]]',boundaryOnly=True),0,a,lambda x:evaluate(x,{}),f,'black',9,None)
        self.assertEqual(len(a.collections[0].get_segments()),4)

    def test_quantities(self):
        self.assertEqual(evaluate('power2((u)+1j*(v))',dict(u=3,v=4)),25)
        self.assertEqual(evaluate('mean((m)[:,1])',dict(m=np.array([[0,2],[1,6]]))),4)
