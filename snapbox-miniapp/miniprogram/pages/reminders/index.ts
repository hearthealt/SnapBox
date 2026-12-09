import { listReminders } from '../../api/records';
import { presentSummary } from '../../model/presentation';
import type { Summary } from '../../model/presentation';
import { detail } from '../../platform/routes';
import { friendlyTime } from '../../model/record';
import { repeatLabel } from '../../model/reminder';
import { goLogin } from '../../platform/routes';
import { PageView } from '../../state/page-view';
import { sessionView } from '../../state/session';
const view=new PageView();
Page({
  data:{loading:false,error:'',authenticated:false,due:[] as Summary[],upcoming:[] as Summary[]},
  onShow(){view.show(this,({profile},visible)=>{this.setData({authenticated:Boolean(profile),due:[],upcoming:[]});if(visible&&profile)void this.refresh();});},
  onHide(){view.hide(this);this.setData({due:[],upcoming:[]});},
  onUnload(){view.unload(this);},
  login(){return goLogin(this);},
  async onPullDownRefresh(){try{await this.refresh();}finally{wx.stopPullDownRefresh();}},
  async refresh(){
    const {profile,revision}=sessionView();if(!profile)return;
    const live=view.latest(this);this.setData({loading:true,error:''});
    try {
      const due:{at:number;row:Summary}[]=[],upcoming:Summary[]=[];
      const reminders=await listReminders(revision), now=Date.now();
      for(const record of reminders) if(record.remindAt){
        const repeat=repeatLabel(record.reminderRepeat), at=Date.parse(record.remindAt);
        const row=(time:string)=>({...presentSummary(record,profile.zoneId),
          meta:[friendlyTime(time,undefined,profile.zoneId),repeat].filter(Boolean).join(' · ')});
        if(at<=now) due.push({at,row:row(record.remindAt)});
        else upcoming.push(row(record.remindAt));
        const last=record.lastRemindedAt?Date.parse(record.lastRemindedAt):NaN;
        if(repeat&&record.lastRemindedAt&&last<=now&&last>now-86_400_000&&last!==at) due.push({at:last,row:row(record.lastRemindedAt)});
      }
      if(live())this.setData({due:due.sort((a,b)=>b.at-a.at).map(({row})=>row),upcoming});
    } catch(error){if(live())this.setData({error:error instanceof Error?error.message:'加载失败'});}
    finally{if(live())this.setData({loading:false});}
  },
  open(event:MiniEvent<{id:string}>){if(sessionView().profile)detail(event.detail.id);},
});
