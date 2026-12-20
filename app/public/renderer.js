import {api,uploadPDF} from './common.js';

export async function openDocument(file){
  if(!file||!file.size||file.size>60*1024*1024)throw new Error('Choose a PDF up to 60 MB.');
  const {id,count,engine}=await uploadPDF(file);
  let closed=false,queue=Promise.resolve();
  return {count,engine,
    page(index){
      const render=async()=>{
        if(closed)throw new Error('This PDF is closed.');
        if(!Number.isInteger(index)||index<0||index>=count)throw new Error('Invalid page number.');
        return api('pdfPage',{id,index});
      };
      const task=queue.then(render);
      queue=task.catch(()=>{});
      return task
    },
    close(){
      if(closed)return;
      closed=true;
      void api('pdfClose',{id}).catch(()=>{});
    }
  }
}
