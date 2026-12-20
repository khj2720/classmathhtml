"""레이아웃 보존 시험용 PPTX(손으로 짠 XML). 사용: py -3 make_test_pptx.py 출력.pptx"""
import base64
import sys
import zipfile

P = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
E = 12700  # 1pt in EMU


def sp(id_, name, x, y, cx, cy, body='', ph=None, geom='rect', fill='<a:noFill/>', line='<a:ln><a:noFill/></a:ln>', anchor='t'):
    nv = f'<p:nvSpPr><p:cNvPr id="{id_}" name="{name}"/><p:cNvSpPr/><p:nvPr>{ph or ""}</p:nvPr></p:nvSpPr>'
    xf = '' if x is None else f'<a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm>'
    sppr = f'<p:spPr>{xf}<a:prstGeom prst="{geom}"><a:avLst/></a:prstGeom>{fill}{line}</p:spPr>'
    tx = f'<p:txBody><a:bodyPr anchor="{anchor}"/><a:lstStyle/>{body}</p:txBody>' if body else ''
    return f'<p:sp>{nv}{sppr}{tx}</p:sp>'


def r(t, sz=2000, extra='', fill=''):
    return f'<a:r><a:rPr lang="ko-KR" sz="{sz}" {extra}>{fill}</a:rPr><a:t>{t}</a:t></a:r>'


def para(*runs, ppr=''):
    return f'<a:p>{ppr}{"".join(runs)}</a:p>'


SLIDE_W, SLIDE_H = 12192000, 6858000
in_ = lambda v: int(v * 914400)  # 인치

shapes = [
    sp(2, 'Title', None, None, None, None, para(r('1. 거듭제곱근의 뜻', 3600, 'b="1"')), ph='<p:ph type="title"/>'),
    sp(3, 'Text', in_(0.6), in_(1.4), in_(8.5), in_(1.2),
       para(r('방정식 '), r('x'), r('n', 2000, 'baseline="30000"'), r(' = a 를 만족하는 x를 a의 '), r('________'), r(' 이라 한다.'))
       + para(r('n이 홀수이면 실수인 n제곱근은 '), r('      ', 2000, 'u="sng"'), r(' 개이다.'))),
    # 빈칸 상자(글 없는 네모, 검은 선)
    sp(4, 'BlankBox', in_(9.4), in_(1.45), in_(1.6), in_(0.6), geom='rect', fill='<a:noFill/>',
       line=f'<a:ln w="{2 * E}"><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:ln>'),
    # 번호 목록
    sp(5, 'List', in_(0.6), in_(2.8), in_(6), in_(1.6),
       para(r('다음 값을 구하시오.', 1800), ppr='<a:pPr marL="0"><a:buNone/></a:pPr>')
       + para(r('∛-8 = ( )', 1800), ppr='<a:pPr marL="342900" indent="-342900"><a:buAutoNum type="arabicParenR"/></a:pPr>')
       + para(r('∜16 = ( )', 1800), ppr='<a:pPr marL="342900" indent="-342900"><a:buAutoNum type="arabicParenR"/></a:pPr>')),
    # 둥근 상자 + 글(채우기)
    sp(6, 'Note', in_(7.2), in_(2.9), in_(5.4), in_(1.1), para(r('정리', 2000, 'b="1"', '<a:solidFill><a:srgbClr val="C00000"/></a:solidFill>'), ppr='<a:pPr algn="ctr"/>'),
       geom='roundRect', fill='<a:solidFill><a:srgbClr val="FFF2CC"/></a:solidFill>',
       line=f'<a:ln w="{E}"><a:solidFill><a:srgbClr val="BF9000"/></a:solidFill></a:ln>', anchor='ctr'),
    # 가로선
    f'<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="7" name="Line"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm><a:off x="{in_(0.6)}" y="{in_(4.6)}"/><a:ext cx="{in_(12)}" cy="0"/></a:xfrm><a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="{2 * E}"><a:solidFill><a:srgbClr val="1B3A5C"/></a:solidFill></a:ln></p:spPr></p:cxnSp>',
    # 그림
    f'<p:pic><p:nvPicPr><p:cNvPr id="8" name="Pic" descr="좌표평면"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="{in_(10.2)}" y="{in_(4.9)}"/><a:ext cx="{in_(2.4)}" cy="{in_(2.2)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>',
    # 표(빈 칸 포함)
    f'''<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="9" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="{in_(0.6)}" y="{in_(4.9)}"/><a:ext cx="{in_(6)}" cy="{in_(1.2)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblGrid><a:gridCol w="{in_(2)}"/><a:gridCol w="{in_(2)}"/><a:gridCol w="{in_(2)}"/></a:tblGrid>
<a:tr h="{in_(0.6)}"><a:tc><a:txBody><a:bodyPr/><a:p>{r("a", 1800)}</a:p></a:txBody><a:tcPr><a:solidFill><a:srgbClr val="D9E2F3"/></a:solidFill></a:tcPr></a:tc><a:tc><a:txBody><a:bodyPr/><a:p>{r("a&gt;0", 1800)}</a:p></a:txBody><a:tcPr/></a:tc><a:tc><a:txBody><a:bodyPr/><a:p>{r("a&lt;0", 1800)}</a:p></a:txBody><a:tcPr/></a:tc></a:tr>
<a:tr h="{in_(0.6)}"><a:tc><a:txBody><a:bodyPr/><a:p>{r("n 홀수", 1800)}</a:p></a:txBody><a:tcPr/></a:tc><a:tc><a:txBody><a:bodyPr/><a:p><a:endParaRPr sz="1800"/></a:p></a:txBody><a:tcPr/></a:tc><a:tc><a:txBody><a:bodyPr/><a:p><a:endParaRPr sz="1800"/></a:p></a:txBody><a:tcPr/></a:tc></a:tr>
</a:tbl></a:graphicData></a:graphic></p:graphicFrame>''',
    # 그룹: 안에 빈칸 상자 하나 + 글
    f'''<p:grpSp><p:nvGrpSpPr><p:cNvPr id="10" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="{in_(7.2)}" y="{in_(5.0)}"/><a:ext cx="{in_(2.6)}" cy="{in_(0.8)}"/><a:chOff x="0" y="0"/><a:chExt cx="{in_(5.2)}" cy="{in_(1.6)}"/></a:xfrm></p:grpSpPr>
{sp(11, "GText", 0, 0, in_(2.6), in_(1.6), para(r("답:", 2000)), anchor="ctr")}
{sp(12, "GBox", in_(2.6), in_(0.2), in_(2.4), in_(1.2), geom="roundRect", line=f'<a:ln w="{2 * E}"><a:solidFill><a:srgbClr val="2B59C3"/></a:solidFill></a:ln>')}
</p:grpSp>''',
]
slide = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld {P}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>{"".join(shapes)}</p:spTree></p:cSld></p:sld>'
layout = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout {P} type="title"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>{sp(2, "Title", in_(0.6), in_(0.3), in_(12), in_(0.9), ph="<p:ph type=\"title\"/>")}</p:spTree></p:cSld></p:sldLayout>'
master = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster {P}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="4400"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="2800"/></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>'
theme = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="T"><a:themeElements><a:clrScheme name="T"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1B3A5C"/></a:dk2><a:lt2><a:srgbClr val="EEF2F8"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1></a:clrScheme></a:themeElements></a:theme>'
pres = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation {P}><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="{SLIDE_W}" cy="{SLIDE_H}"/></p:presentation>'
rels = lambda items: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + ''.join(f'<Relationship Id="{i}" Type="{REL}/{t}" Target="{g}"/>' for i, t, g in items) + '</Relationships>'
png = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAGUlEQVR4nGP4z8DAwMDAxMDAwMDAgCMAADEoAQ2v5YYQAAAAAElFTkSuQmCC')
with zipfile.ZipFile(sys.argv[1], 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
    z.writestr('ppt/presentation.xml', pres)
    z.writestr('ppt/_rels/presentation.xml.rels', rels([('rId1', 'theme', 'theme/theme1.xml'), ('rId2', 'slide', 'slides/slide1.xml')]))
    z.writestr('ppt/slides/slide1.xml', slide)
    z.writestr('ppt/slides/_rels/slide1.xml.rels', rels([('rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'), ('rId2', 'image', '../media/image1.png')]))
    z.writestr('ppt/slideLayouts/slideLayout1.xml', layout)
    z.writestr('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([('rId1', 'slideMaster', '../slideMasters/slideMaster1.xml')]))
    z.writestr('ppt/slideMasters/slideMaster1.xml', master)
    z.writestr('ppt/theme/theme1.xml', theme)
    z.writestr('ppt/media/image1.png', png)
print('ok')
