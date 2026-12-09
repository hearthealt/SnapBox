import type { DraftFile } from '../../state/media-draft';

Component<{items:DraftFile[];removable:boolean;locked:boolean;layout:'compact'|'gallery'|'cover';imageMenu:boolean;preparing:string},{},{open(event:MiniEvent):void;remove(event:MiniEvent):void;openPhotoMenu(event:MiniEvent):void}>({
  properties:{items:{type:Array,value:[]},removable:{type:Boolean,value:false},locked:{type:Boolean,value:false},layout:{type:String,value:'compact'},
    imageMenu:{type:Boolean,value:false},preparing:{type:String,value:''}},
  methods:{
    openPhotoMenu(event) {
      if (!this.data.imageMenu || this.data.locked || this.data.preparing) return;
      const id = event.currentTarget.dataset.id;
      // 只有详情中已显示的图片才响应长按。
      if (typeof id === 'string' && this.data.items.some((item) => item.id === id && item.kind === 'image' && item.local)) {
        this.triggerEvent('photomenu', { id });
      }
    },
    open(event){this.triggerEvent('open',{id:event.currentTarget.dataset.id});},
    remove(event){if(!this.data.locked)this.triggerEvent('remove',{id:event.currentTarget.dataset.id});},
  },
});
