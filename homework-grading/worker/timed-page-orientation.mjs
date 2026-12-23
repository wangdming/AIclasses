// Model coordinates refer to the upright difference image. Persist marks in
// the original uploaded photo's coordinate system for the teacher viewer.
export function restoreTimedPhotoAnchor(anchor,orientationDegrees=0){
  if(orientationDegrees===0)return anchor;
  const {x,y,w,h,...rest}=anchor;
  const round=value=>Math.round(value*1e6)/1e6;
  if(orientationDegrees===180)
    return {...rest,x:round(1-x-w),y:round(1-y-h),w,h};
  if(orientationDegrees===90)
    return {...rest,x:round(y),y:round(1-x-w),w:h,h:w};
  if(orientationDegrees===270)
    return {...rest,x:round(1-y-h),y:round(x),w:h,h:w};
  throw new Error('照片方向无效');
}
