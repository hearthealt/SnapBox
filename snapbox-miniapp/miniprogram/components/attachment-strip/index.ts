import type { DraftFile } from '../../state/media-draft';

Component<{items:DraftFile[];removable:boolean;locked:boolean;layout:'compact'|'gallery'|'cover';album:boolean;saving:string},{},{open(event:MiniEvent):void;remove(event:MiniEvent):void;savePhoto(event:MiniEvent):void}>({
  properties:{items:{type:Array,value:[]},removable:{type:Boolean,value:false},locked:{type:Boolean,value:false},layout:{type:String,value:'compact'},
    album:{type:Boolean,value:false},saving:{type:String,value:''}},
  methods:{
    savePhoto(event){if(this.data.album&&!this.data.saving)this.triggerEvent('savephoto',{id:event.currentTarget.dataset.id});},
    open(event){this.triggerEvent('open',{id:event.currentTarget.dataset.id});},
    remove(event){if(!this.data.locked)this.triggerEvent('remove',{id:event.currentTarget.dataset.id});},
  },
});
