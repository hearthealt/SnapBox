import type { Summary } from '../../model/presentation';
import { readMedia } from '../../state/media-read';
import { sessionView } from '../../state/session';

type Props = { item: Summary & { time?: string }; canComplete: boolean; canMenu: boolean; selecting: boolean; selected: boolean; layout: 'compact' | 'catalog' | 'gallery' };
interface Cover { ready: boolean; near: boolean; key: string; requested: boolean; observer?: WxIntersectionObserver }
const covers=new WeakMap<object,Cover>();
Component<Props, { failed: boolean; downloaded:string }, { open():void; complete():void; menu():void; missing():void; loadCover():void }>({
  properties:{item:{type:Object,value:{}},canComplete:{type:Boolean,value:false},canMenu:{type:Boolean,value:false},selecting:{type:Boolean,value:false},selected:{type:Boolean,value:false},layout:{type:String,value:'compact'}},
  data:{failed:false,downloaded:''},
  lifetimes:{
    attached(){covers.set(this,{ready:false,near:false,key:'',requested:false});},
    ready(){const cover=covers.get(this);if(cover){cover.ready=true;this.loadCover();}},
    detached(){const cover=covers.get(this);covers.delete(this);cover?.observer?.disconnect();},
  },
  pageLifetimes:{show(){this.loadCover();}},
  observers:{'item.cover, item.coverPath'(){this.loadCover();}},
  methods:{
    loadCover(){
      const current=covers.get(this);
      if(!current)return;
      const path=this.data.item?.coverPath;
      const {profile,revision}=sessionView();
      const key=profile&&path&&!this.data.item.cover?revision+':'+path:'';
      if(current.key!==key){current.key=key;current.requested=false;this.setData({failed:false,downloaded:''});}
      if(!key||!path||!current.ready||current.requested)return;
      // 原生 image 的 lazy-load 只管渲染；临近可见区才发起带鉴权的下载。
      if(!current.near&&this.createIntersectionObserver){
        if(current.observer)return;
        try{
          const observer=this.createIntersectionObserver({thresholds:[0,0.01]});
          current.observer=observer;
          observer.relativeToViewport({top:120,bottom:200}).observe('.row-cover',({intersectionRatio})=>{
            if(intersectionRatio<=0||covers.get(this)!==current)return;
            current.near=true; current.observer=undefined; observer.disconnect(); this.loadCover();
          });
          return;
        }catch{current.observer?.disconnect();current.observer=undefined;}
      }
      current.requested=true;
      const live=()=>covers.get(this)===current&&current.key===key&&revision===sessionView().revision;
      void readMedia(revision,path,false,'preview').then(downloaded=>{
        if(live()) this.setData({downloaded,failed:false});
      }).catch(()=>{if(live())current.requested=false;});
    },
    open(){this.triggerEvent('open',{id:this.data.item.id});},
    complete(){this.triggerEvent('complete',{id:this.data.item.id,version:this.data.item.version});},
    menu(){this.triggerEvent('menu',{id:this.data.item.id,version:this.data.item.version});},
    missing(){this.setData({failed:true});},
  },
});
