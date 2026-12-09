import type { DraftFile } from '../../state/media-draft';

Component<{items:DraftFile[];removable:boolean;locked:boolean;layout:'compact'|'gallery'|'cover'},{},{open(event:MiniEvent):void;remove(event:MiniEvent):void}>({
  properties:{items:{type:Array,value:[]},removable:{type:Boolean,value:false},locked:{type:Boolean,value:false},layout:{type:String,value:'compact'}},
  methods:{
    open(event){this.triggerEvent('open',{id:event.currentTarget.dataset.id});},
    remove(event){if(!this.data.locked)this.triggerEvent('remove',{id:event.currentTarget.dataset.id});},
  },
});
