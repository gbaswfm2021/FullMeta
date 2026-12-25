import json, tempfile, unittest
from pathlib import Path
from unittest.mock import patch
from PIL import Image
import render

class DrawingTests(unittest.TestCase):
    def test_connector(self):
        g=dict(id='g',panel='p',scale=2,x='1',y='2')
        a=dict(kind='rectangle',panel='p',parentGroup='g',x='0',y='0',boxWidth=2,boxHeight=2)
        b=dict(a,parentGroup='',x='11',y='7')
        l=dict(panel='p',fromBox='a',toBox='b',startSide='Right',endSide='Left',route='Orthogonal')
        def line():return render.route_line(l,dict(a=a,b=b),dict(g=g),float)
        self.assertEqual(json.loads(line()['x']),[5,8,8,11])
        self.assertEqual(json.loads(line()['y']),[4,4,8,8])
        g['visible']=False
        self.assertIsNone(line())
        g.update(visible=True,parentGroup='g')
        with self.assertRaises(ValueError):line()

    def test_images(self):
        with tempfile.TemporaryDirectory() as d, patch.object(render,'root',Path(d)):
            for suffix in ('jpg','png','svg'):
                path=Path(d)/('example.'+suffix)
                if suffix=='svg':
                    path.write_text('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="8"><rect width="10" height="8" fill="red"/></svg>')
                else:Image.new('RGB',(10,8),'red').save(path)
                img=render.drawing_image(dict(path=str(path),imageCrop='[0,1,6,4]'))
                self.assertEqual(img.shape,(3,6,4))
                self.assertGreater(img[0,0,0],250)
                with self.assertRaises(ValueError):render.drawing_image(dict(path=str(path),imageCrop='[0,1,12,4]'))
