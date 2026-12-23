"""Detect two logical pages per sheet. Order never substitutes for visual evidence."""
import cv2 as cv
import numpy as np

def prepare(templates):
    if len(templates)<2 or any(not .59 < t['image'].shape[1]/t['image'].shape[0] < .85 for t in templates):
        return None
    detector=cv.SIFT_create(nfeatures=3200)
    size=(710,1030)
    refs=[]
    for t in templates:
        image=cv.resize(cv.cvtColor(t['image'],cv.COLOR_BGR2GRAY),size,interpolation=cv.INTER_AREA)
        key,desc=detector.detectAndCompute(image,None)
        if desc is None or len(key)<24:
            refs.append(None)
            continue
        matcher=cv.FlannBasedMatcher(dict(algorithm=1,trees=4),dict(checks=48))
        matcher.add([desc])
        matcher.train()
        refs.append((np.float32([k.pt for k in key]),matcher))
    return detector,refs

def composite(templates,output,save=False):
    out=[]
    for i in range(0,len(templates),2):
        parts=[cv.resize(t['image'],(950,1344),interpolation=cv.INTER_AREA) for t in templates[i:i+2]]
        image=np.hstack(parts)
        f=output/f'template-{i//2+1:03d}.jpg'
        if save and not cv.imwrite(str(f),image):
            raise OSError('spread template unavailable')
        out.append({'file':str(f),'number':i//2+1,'image':image})
    return out

def half_match(image,x0,x1,y0,y1,detector,refs):
    crop=image[y0:y1,x0:x1]
    key,desc=detector.detectAndCompute(cv.resize(crop,(710,1030),interpolation=cv.INTER_AREA),None)
    if desc is None or len(key)<20:return None
    coords=np.float32([k.pt for k in key])
    candidates=[]
    for idx,ref in enumerate(refs):
        if ref is None: continue
        pts,matcher=ref
        good=[m for m,n in matcher.knnMatch(desc,k=2) if m.distance<.78*n.distance]
        if len(good)<12:continue
        a=coords[[m.queryIdx for m in good]]
        b=pts[[m.trainIdx for m in good]]
        matrix,mask=cv.estimateAffinePartial2D(a,b,method=cv.RANSAC,ransacReprojThreshold=6)
        if matrix is None or not .65<np.hypot(*matrix[0,:2])<1.42:continue
        angle=np.degrees(np.arctan2(matrix[1,0],matrix[0,0]))
        if min(abs(angle),180-abs(angle))>9:continue
        sel=mask.ravel()>0
        a=a[sel]*[(x1-x0)/710,(y1-y0)/1030]+[x0,y0]
        b=b[sel]*[950/710,1344/1030]
        candidates.append((len(a),idx+1,a,b,abs(angle)>90,len(good)))
    if not candidates:return None
    candidates.sort(key=lambda t:-t[0])
    if len(candidates)>1 and candidates[0][0]<2*candidates[1][0]:return None
    return candidates[0]

def match(image,model,spreads,padding=None):
    h,w=image.shape[:2]
    gray=cv.cvtColor(image,cv.COLOR_BGR2GRAY)
    y=np.where((gray<195).mean(axis=1)>.02)[0]
    if len(y)<50:return None
    stacked=h>w and y[-1]-y[0]>.62*h
    rotation=270 if stacked else 0
    if stacked:gray=cv.rotate(gray,cv.ROTATE_90_COUNTERCLOCKWISE)
    height,width=gray.shape
    # A padded gutter search window is for feature extraction only. Geometry
    # and page ownership come from the measured matches against every page.
    rows=np.where((gray<195).mean(axis=1)>.02)[0]
    if len(rows)<50:return None
    pad=int((rows[-1]-rows[0])*.05)
    y0,y1=max(0,rows[0]-pad),min(height,rows[-1]+pad+1)
    center=width//2
    margin=max(0,round((width-2*(y1-y0)*.72)/2))
    if margin>.15*width: return None
    def locate(x0,x1):
        for pad_x in ((margin,0,int(.05*width)) if padding is None else (int(padding*width),)):
            result=half_match(gray,x0+pad_x,x1-pad_x,y0,y1,*model)
            if result is not None:return result
        return None
    parts=[locate(0,center),locate(center,width)]
    if any(p is None for p in parts) or parts[0][4]!=parts[1][4]:return None
    if parts[0][4]:
        parts.reverse()
        rotation=(rotation+180)%360
        gray=cv.rotate(gray,cv.ROTATE_180)
    first,second=[p[1] for p in parts]
    if first%2!=1 or second!=first+1:return None
    template=spreads[first//2]
    target=np.vstack([p[2] for p in parts])
    if parts[0][4]:target=[width-1,height-1]-target
    source=np.vstack([p[3]+[i*950,0] for i,p in enumerate(parts)])
    # A two-page photocopy often shears independently on either side of the
    # gutter. Never let the stronger side determine both transformations.
    evidence=[]
    matrices=[]
    selected=[]
    for side,p in enumerate(parts):
        pick=(source[:,0]//950==side)
        x=source[pick]-[950*side,0]
        y=target[pick]
        if len(x)<12:return None
        affine,_=cv.estimateAffine2D(x,y,method=cv.RANSAC,ransacReprojThreshold=max(4,width*.005))
        if affine is None or affine[0,0]<=0 or not .52*width < affine[0,0]*1900 < 1.35*width:return None
        ref=cv.cvtColor(template['image'][:,side*950:(side+1)*950],cv.COLOR_BGR2GRAY)
        seed=affine.astype('float32')
        for size,blur in ((.38,7),(.65,5)):
            a=seed.copy()
            a[:,2]*=size
            try:
                _,a=cv.findTransformECC(cv.resize(ref,None,fx=size,fy=size,interpolation=cv.INTER_AREA),
                        cv.resize(gray,None,fx=size,fy=size,interpolation=cv.INTER_AREA),
                        a,cv.MOTION_AFFINE,(cv.TERM_CRITERIA_EPS|cv.TERM_CRITERIA_COUNT,12,.00002),None,blur)
            except cv.error:break
            a[:,2]/=size
            if not np.isfinite(a).all() or np.linalg.norm(a[:,:2]-affine[:,:2])>.12 or np.linalg.norm(a[:,2]-affine[:,2])>.06*width:break
            seed=a
        affine=seed
        if np.linalg.det(affine[:,:2])<=0:return None
        zoom=np.linalg.svd(affine[:,:2],compute_uv=False)
        if zoom[0]>1.2*zoom[1] or abs(affine[0,1])>.15*zoom[0] or affine[0,0]<=0:return None
        quad=np.float32([[0,0],[950,0],[950,1344],[0,1344]])
        corners=cv.transform(quad[None],affine)[0]
        ratio=cv.contourArea(corners)/(height*width)
        if not .135<ratio<.68 or np.any(corners<[-width*.12,-height*.12]) or np.any(corners>[width*1.12,height*1.12]):return None
        if abs(corners[:,0].mean()/width-(.25+side*.50))>.12:return None
        observed=cv.warpAffine(gray,affine,(950,1344),flags=cv.INTER_LINEAR|cv.WARP_INVERSE_MAP,borderValue=255)
        edges=cv.dilate(cv.Canny(observed,70,150),np.ones((7,7),np.uint8))
        expected=cv.Canny(ref,70,150)
        sel=np.linalg.norm(cv.transform(x[None],affine)[0]-y,axis=1)<max(6,width*.007)
        selected.extend(x[sel]+[side*950,0])
        coverage=cv.contourArea(cv.convexHull(np.float32(x[sel])))/(950*1344) if sel.sum()>2 else 0
        ink=expected[40:-40,40:-40]>0
        matched=edges[40:-40,40:-40]>0
        overlap=float(matched[ink].mean()) if ink.any() else 0
        noise=max(float(np.roll(matched,k,axis=0)[ink].mean()) for k in (-24,24)) if ink.any() else 1
        evidence.append([int(sel.sum()),round(coverage,4),round(overlap,4),round(overlap-noise,4)])
        matrices.append(np.vstack((affine,[0,0,1])) @ np.array([[1,0,-950*side],[0,1,0],[0,0,1]]))
    if not len(selected):return None
    seams=np.array([[950,950],[0,1344],[1,1]])
    if np.max(np.abs((matrices[0]-matrices[1])@seams))>.09*width:return None
    span=np.ptp(selected,axis=0)/[1900,1344]
    return dict(template=template,rotation=rotation,logicalPages=[first,second],proof=evidence,
                matrix=matrices[0],panels=matrices,inliers=len(selected),ratio=len(selected)/sum(p[5] for p in parts),
                coverage=float(span[0]*span[1]),edgeOverlap=min(p[2] for p in evidence),method='verified_spread')

def verified(r):
    if not r or len(r.get('proof',[]))!=2:return False
    # Dense line matches alone cannot establish a page. Require independent
    # coverage and a margin over the vertically shifted control on each side.
    return all(n>=20 and area>=.04 and overlap>=.65 and margin>=.15 and
               (area>=.07 or (overlap>=.85 and margin>=.30))
               for n,area,overlap,margin in r['proof'])

def classify(templates,photos,output,scaled,aligned_result,classify_only,required):
    import time
    started=time.monotonic()
    cv.setRNGSeed(113)
    model=prepare(templates)
    if model is None:
        if required:raise ValueError('paired templates invalid')
        return None
    sheets=composite(templates,output)
    rendered=time.monotonic()
    results=[]
    for i,path in enumerate(photos):
        cv.setRNGSeed(113)
        img=cv.imread(str(path))
        if img is None:raise ValueError('unreadable source')
        image,factor=scaled(img)
        del img
        # The cut used for SIFT can hide feature clusters near a margin.
        # Retry bounded alternative crops without relaxing either panel's tests.
        r=None
        for inset in (.025,None,.04):
            candidate=match(image,model,sheets,inset)
            if candidate:
                if r and (candidate['logicalPages'],candidate['rotation'])!=(r['logicalPages'],r['rotation']):
                    break
                r=candidate
                if verified(r):break
        if not verified(r):
            if i==0 and not required and not r:
                # A two-panel preview can also have a full-spread blank.
                # Preserve single-page matching where no pair is established.
                return None
            results.append({'inputIndex':i,'status':'unmatched','templatePage':None})
            break
        angle=r['rotation']
        if angle:
            image=cv.rotate(image,{90:cv.ROTATE_90_CLOCKWISE,180:cv.ROTATE_180,270:cv.ROTATE_90_COUNTERCLOCKWISE}[angle])
        student={'image':image,'orientationDegrees':angle,'whole_file':path,
                 'panels':r['panels']}
        row=aligned_result(i,output,r['template'],student,r,factor,classify_only)
        row.update(logicalPages=r['logicalPages'],proof=r['proof'])
        results.append(row)
        if row['status']!='aligned':break
    if len(results)!=len(photos):
        results.extend({'inputIndex':i,'status':'skipped','templatePage':None}
                       for i in range(len(results),len(photos)))
    composite(templates,output,save=True)
    return dict(layout='paired_pages',templatePages=len(sheets),sourcePages=len(templates),
                pages=results,templateImages=[s['file'] for s in sheets],started=started,
                renderMs=round((rendered-started)*1000),classifyMs=round((time.monotonic()-rendered)*1000))
