import { listReminders } from '../../api/records';
import { presentSummary } from '../../model/presentation';
import type { Summary } from '../../model/presentation';
import { detail } from '../../platform/routes';
import { friendlyTime } from '../../model/record';
import { goLogin } from '../../platform/routes';
import { PageView } from '../../state/page-view';
import { sessionView } from '../../state/session';
const view=new PageView();
Page({
  data:{loading:false,error:'',authenticated:false,due:[] as Summary[],upcoming:[] as Summary[]},
  onShow(){view.show(this,({profile},visible)=>{this.setData({authenticated:Boolean(profile),due:[],upcoming:[]});if(visible&&profile)void this.refresh();});},
  onHide(){view.hide(this);this.setData({due:[],upcoming:[]});},
  onUnload(){view.unload(this);},
  login(){goLogin();},
  async onPullDownRefresh(){try{await this.refresh();}finally{wx.stopPullDownRefresh();}},
  async refresh(){
    const {profile,revision}=sessionView();if(!profile)return;
    const live=view.latest(this);this.setData({loading:true,error:''});
    try {
      const due:Summary[]=[],upcoming:Summary[]=[];
      for(const record of await listReminders(revision)) if(record.remindAt){
        (Date.parse(record.remindAt)<=Date.now()?due:upcoming).push({...presentSummary(record),meta:friendlyTime(record.remindAt)});
      }
      if(live())this.setData({due,upcoming});
    } catch(error){if(live())this.setData({error:error instanceof Error?error.message:'加载失败'});}
    finally{if(live())this.setData({loading:false});}
  },
  open(event:MiniEvent<{id:string}>){if(sessionView().profile)detail(event.detail.id);},
});
