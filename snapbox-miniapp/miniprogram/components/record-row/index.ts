import type { Summary } from '../../model/presentation';
import { readMedia } from '../../state/media-draft';
import { sessionView } from '../../state/session';

type Props = { item: Summary & { time?: string }; canComplete: boolean; canMenu: boolean; selecting: boolean; selected: boolean; layout: 'compact' | 'catalog' | 'gallery' };
const pending=new WeakMap<object,object>();
Component<Props, { failed: boolean; downloaded:string }, { open():void; complete():void; menu():void; missing():void; loadCover():void }>({
  properties:{item:{type:Object,value:{}},canComplete:{type:Boolean,value:false},canMenu:{type:Boolean,value:false},selecting:{type:Boolean,value:false},selected:{type:Boolean,value:false},layout:{type:String,value:'compact'}},
  data:{failed:false,downloaded:''},
  lifetimes:{attached(){this.loadCover();},detached(){pending.delete(this);}},
  observers:{'item.cover, item.coverPath'(){this.loadCover();}},
  methods:{
    loadCover(){
      const current={};pending.set(this,current);this.setData({failed:false,downloaded:''});
      const path=this.data.item?.coverPath;
      if(!path)return;
      const {profile,revision}=sessionView();
      if(profile) void readMedia(revision,path).then(downloaded=>{
        if(pending.get(this)===current&&revision===sessionView().revision) this.setData({downloaded});
      }).catch(()=>{});
    },
    open(){this.triggerEvent('open',{id:this.data.item.id});},
    complete(){this.triggerEvent('complete',{id:this.data.item.id,version:this.data.item.version});},
    menu(){this.triggerEvent('menu',{id:this.data.item.id,version:this.data.item.version});},
    missing(){this.setData({failed:true});},
  },
});
