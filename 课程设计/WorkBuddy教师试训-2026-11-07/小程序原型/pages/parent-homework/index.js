const {request,uploadPhoto,imageFile}=require('../../parent-api');
Page({data:{id:'',homework:null,submission:null,collectionStatus:'',photos:[],busy:false,progress:'',loading:true,error:'',canEdit:false},
  onLoad(q){if(wx.getStorageSync('pendingHomeworkId')===q.id)wx.removeStorageSync('pendingHomeworkId');this.setData({id:q.id});this.load();},
  async load(){this.setData({loading:true,error:'',homework:null});try{const data=await request('/homeworks/'+this.data.id);const h=data.homework;const canEdit=h.mode==='photo'&&h.parent_upload_enabled&&h.status==='published'&&(!h.due_at||new Date(h.due_at).getTime()>Date.now());this.setData({homework:h,submission:data.submission,collectionStatus:data.collectionStatus,photos:(data.photos||[]).map(x=>({...x,local:'',loadError:false})),canEdit});this.loadImages();}catch(e){if(e.statusCode===401)return wx.reLaunch({url:'/pages/parent-bind/index'});this.setData({error:e.message});}finally{this.setData({loading:false});}},
  async loadImage(index){const photo=this.data.photos[index];if(!photo)return;this.setData({[`photos[${index}].loadError`]:false});try{const local=await imageFile(photo.id);if(this.data.photos[index]?.id===photo.id)this.setData({[`photos[${index}].local`]:local});}catch{if(this.data.photos[index]?.id===photo.id)this.setData({[`photos[${index}].loadError`]:true});}},
  loadImages(){this.data.photos.forEach((_,index)=>this.loadImage(index));},
  retryImage(e){this.loadImage(e.currentTarget.dataset.index);},
  choose(){if(this.data.busy||!this.data.canEdit||this.data.submission?.status==='submitted')return;wx.chooseMedia({count:9,mediaType:['image'],sourceType:['album','camera'],success:async r=>{const files=r.tempFiles||[];if(!files.length)return;this.setData({busy:true});try{for(let i=0;i<files.length;i++){this.setData({progress:`正在上传 ${i+1}/${files.length} 张`});await uploadPhoto(this.data.id,files[i].tempFilePath,percent=>this.setData({progress:`正在上传 ${i+1}/${files.length} 张 · ${percent}%`}));}await this.load();wx.showToast({title:'照片已保存',icon:'success'});}catch(e){await this.load();wx.showModal({title:'上传未完成',content:e.message,showCancel:false});}finally{this.setData({busy:false,progress:''});}}});},
  preview(e){const paths=this.data.photos.map(x=>x.local).filter(Boolean);if(paths.length)wx.previewImage({current:this.data.photos[e.currentTarget.dataset.index]?.local||paths[0],urls:paths});},
  remove(e){if(this.data.busy||!this.data.canEdit||this.data.submission?.status==='submitted')return;const photo=this.data.photos[e.currentTarget.dataset.index];if(!photo)return;wx.showModal({title:'删除照片',content:'确定删除这张照片？',success:async r=>{if(!r.confirm)return;this.setData({busy:true});try{await request('/photos/'+photo.id,'DELETE');await this.load();wx.showToast({title:'已删除',icon:'success'});}catch(err){wx.showToast({title:err.message,icon:'none'});}finally{this.setData({busy:false});}}});},
  async submit(){if(this.data.busy||!this.data.canEdit||this.data.submission?.status==='submitted'||!this.data.photos.length)return;this.setData({busy:true});try{await request('/homeworks/'+this.data.id+'/submit','POST');await this.load();wx.showToast({title:'提交成功',icon:'success'});}catch(e){wx.showToast({title:e.message,icon:'none'});}finally{this.setData({busy:false});}},
  deleteSubmission(){if(this.data.busy||!this.data.canEdit||this.data.submission?.status!=='submitted')return;
    wx.showModal({title:'删除已提交作业',content:'删除后，教师收件状态会更新。需要重新上传照片才能再次提交。',confirmText:'继续',success:first=>{
      if(!first.confirm)return;
      wx.showModal({title:'再次确认删除',content:'确定删除本次提交的全部照片吗？此操作不能撤销。',confirmText:'确认删除',confirmColor:'#c9575d',success:async second=>{
        if(!second.confirm)return;
        this.setData({busy:true});
        try{await request('/homeworks/'+this.data.id+'/submission','DELETE');await this.load();wx.showToast({title:'已删除，可重新提交',icon:'none'});}
        catch(error){wx.showModal({title:'删除失败',content:error.message,showCancel:false});}
        finally{this.setData({busy:false});}
      }});
    }});
  },
  home(){wx.reLaunch({url:'/pages/parent-home/index'});},
  switchStudent(){wx.showModal({title:'重新选择学生',content:'将解除当前设备的学生绑定，再重新填写资料。',success:async r=>{if(!r.confirm)return;await request('/logout','POST').catch(()=>{});wx.removeStorageSync('parentToken');wx.reLaunch({url:'/pages/parent-bind/index'});}});}
});
