import { deleteTag,listTags,saveTag } from '../../api/records';
import type { Tag } from '../../model/record';
import { ask,notify,pick } from '../../platform/actions';
import { goLogin } from '../../platform/routes';
import { PageView } from '../../state/page-view';
import { sessionView } from '../../state/session';
import { showError } from '../../platform/actions';
const view=new PageView();
Page({
  data:{loading:false,error:'',authenticated:false,tags:[] as Tag[],editing:false,name:'',id:'',busy:false},
  onShow(){view.show(this,({profile},visible)=>{this.setData({authenticated:Boolean(profile),tags:[],editing:false,busy:false});if(visible&&profile)void this.refresh();});},
  onHide(){view.hide(this);this.setData({tags:[],editing:false});},
  onUnload(){view.unload(this);},
  login(){return goLogin(this);},
  async onPullDownRefresh(){try{await this.refresh();}finally{wx.stopPullDownRefresh();}},
  async refresh(){
    const {revision,profile}=sessionView();if(!profile)return;
    const live=view.latest(this);this.setData({loading:true,error:''});
    try{const tags=await listTags(revision);if(live())this.setData({tags});}
    catch(error){if(live())this.setData({error:error instanceof Error?error.message:'加载失败'});}
    finally{if(live())this.setData({loading:false});}
  },
  create(){if(!this.data.busy)this.setData({editing:true,id:'',name:''});},
  cancel(){if(!this.data.busy)this.setData({editing:false});},
  changeName(event:MiniInput){if(!this.data.busy)this.setData({name:event.detail.value});},
  async open(event:MiniEvent){
    const tag=this.data.tags.find(t=>t.id===event.currentTarget.dataset.id);if(!tag||this.data.busy)return;
    const revision=sessionView().revision,choice=await pick(['改名','删除标签']);
    if(!view.visible(this)||revision!==sessionView().revision||this.data.busy)return;
    if(choice===0){this.setData({editing:true,name:tag.name,id:tag.id});return;}
    if(choice!==1||!await ask('删除标签','只移除标签，不删除收纳记录。','删除')||!view.visible(this)||revision!==sessionView().revision)return;
    this.setData({busy:true});
    try{await deleteTag(revision,tag.id);if(view.visible(this))await this.refresh();}
    catch(error){if(view.visible(this))showError(error);}
    finally{if(view.visible(this))this.setData({busy:false});}
  },
  async save(){
    if(!this.data.editing||this.data.busy)return;
    const name=this.data.name.trim();if(!name||Array.from(name).length>32){notify('标签名应为 1 到 32 字');return;}
    const {revision}=sessionView();this.setData({busy:true});
    try{await saveTag(revision,name,this.data.id||undefined);if(view.visible(this)){this.setData({editing:false});await this.refresh();}}
    catch(error){if(view.visible(this))showError(error);}
    finally{if(view.visible(this))this.setData({busy:false});}
  },
});
