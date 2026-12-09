import { changeRecord,listTrash,trashRecord } from '../../api/records';
import type { TrashItem } from '../../api/records';
import { ask,notify } from '../../platform/actions';
import { friendlyTime } from '../../model/record';
import { goLogin } from '../../platform/routes';
import { PageView } from '../../state/page-view';
import { sessionView } from '../../state/session';
import { showError } from '../../platform/actions';
const view=new PageView();
Page({
  data:{loading:false,error:'',authenticated:false,items:[] as (TrashItem&{description:string})[],cursor:'',busy:false},
  onShow(){view.show(this,({profile},visible)=>{this.setData({authenticated:Boolean(profile),items:[],cursor:'',busy:false});if(visible&&profile)void this.refresh();});},
  onHide(){view.hide(this);this.setData({items:[],cursor:''});},
  onUnload(){view.unload(this);},
  login(){return goLogin(this);},
  async onPullDownRefresh(){try{await this.refresh();}finally{wx.stopPullDownRefresh();}},
  onReachBottom(){if(this.data.cursor&&!this.data.loading&&!this.data.busy)void this.refresh(this.data.cursor);},
  async refresh(cursor?:unknown){
    const next=typeof cursor==='string'?cursor:undefined;
    const {profile,revision}=sessionView();if(!profile)return;
    const live=view.latest(this);this.setData({loading:true,error:''});
    try{
      const result=await listTrash(revision,next);if(!live())return;
      const previous=next?this.data.items:[];
      const items=[...previous,...result.items.filter(item=>!previous.some(r=>r.id===item.id)).map(item=>({...item,description:'保留至 '+friendlyTime(item.purgeAfter,undefined,profile.zoneId)}))];
      this.setData({items,cursor:result.nextCursor||''});
    }catch(error){if(live())this.setData({error:error instanceof Error?error.message:'加载失败'});}
    finally{if(live())this.setData({loading:false});}
  },
  restore(event:MiniEvent){void this.change(String(event.currentTarget.dataset.id),false);},
  purge(event:MiniEvent){void this.change(String(event.currentTarget.dataset.id),true);},
  async change(id:string,permanent:boolean){
    const item=this.data.items.find(r=>r.id===id);const {revision}=sessionView();
    if(!item||this.data.busy)return;
    if(permanent&&!await ask('永久删除','记录和附件将无法恢复。','永久删除'))return;
    if(!view.visible(this)||revision!==sessionView().revision||this.data.busy)return;
    this.setData({busy:true});
    try{
      if(permanent)await trashRecord(revision,id,item.version,true);
      else await changeRecord(revision,id,item.version,'restore');
      if(view.visible(this)){notify(permanent?'已永久删除':'已恢复',true);await this.refresh();}
    }catch(error){if(view.visible(this)){showError(error);await this.refresh();}}
    finally{if(view.visible(this))this.setData({busy:false});}
  },
});
