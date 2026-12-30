// Isolated CLI fixture, compiled into a private temporary folder on Windows.
// No network, accounts or story content. Record routing evidence, never prompts.
using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Collections.Generic;
using System.Diagnostics;
class Writer {
    static string Arg(string[] args, string key) {
        int i=Array.IndexOf(args,key);
        return i<0 ? "" : args[i+1];
    }
    static JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength=16000000 };
    static void Emit(object body) { Console.WriteLine(json.Serialize(body)); Console.Out.Flush(); }
    static string Inject(string id,string input,string phase,out int count) {
        string dir=Path.Combine(Directory.GetCurrentDirectory(),".agents");
        var config=(Dictionary<string,object>)json.DeserializeObject(File.ReadAllText(Path.Combine(dir,"hooks.json")));
        var hooks=(Dictionary<string,object>)config["pod-writer"];
        var spec=(Dictionary<string,object>)((object[])hooks[phase])[0];
        if((string)spec["command"]!="node ./pod-writer-hook.mjs")throw new Exception("Missing injection hook");
        var start=new ProcessStartInfo("node.exe","./pod-writer-hook.mjs"){
            WorkingDirectory=dir,UseShellExecute=false,CreateNoWindow=true,
            RedirectStandardInput=true,RedirectStandardOutput=true,StandardOutputEncoding=new UTF8Encoding(false)
        };
        using(var p=Process.Start(start)){
            p.StandardInput.Write(json.Serialize(new{conversationId=id,hookEventName=phase,lastUserInput=input}));
            p.StandardInput.Close();
            string result=p.StandardOutput.ReadToEnd();
            p.WaitForExit();
            var response=(Dictionary<string,object>)json.DeserializeObject(result);
            count=0;
            if(!response.ContainsKey("injectSteps"))return "";
            var sb=new StringBuilder();
            foreach(Dictionary<string,object> part in (object[])response["injectSteps"]){
                var content=(Dictionary<string,object>)part["systemMessage"];
                string body=(string)content["systemMessage"];
                if(Encoding.UTF8.GetByteCount(body)>20480)throw new Exception("Oversized step");
                sb.Append(body);
                count++;
            }
            return sb.ToString();
        }
    }
    static int Main(string[] args) {
        Console.InputEncoding=new UTF8Encoding(false);
        Console.OutputEncoding=new UTF8Encoding(false);
        if (Environment.GetEnvironmentVariable("POD_WRITER_WORKER")!="1" ||
            Environment.GetEnvironmentVariable("POD_HOME")!=null ||
            Environment.GetEnvironmentVariable("OPENAI_API_KEY")!=null) return 3;
        if (args.Length==1 && args[0]=="models") {
            Console.WriteLine("test-a-low\tTest A (Low)\ntest-a-high\tTest A (High)\ntest-b\tTest B\norchestrator-internal\tSystem");
            return 0;
        }
        if (Arg(args,"--input-format")!="stream-json" || Arg(args,"--output-format")!="stream-json" ||
            !Arg(args,"--settings").Contains("command(*)") || !Arg(args,"--settings").Contains("mcp(*)")) return 4;
        string root=AppDomain.CurrentDomain.BaseDirectory;
        string id=Arg(args,"--conversation"), model=Arg(args,"--model");
        bool fresh=id=="";
        if(fresh)id=Guid.NewGuid().ToString();
        Emit(new { @event="init",conversation_id=id,init=new{model=model} });
        var line=Console.ReadLine();
        var ev=json.Deserialize<Dictionary<string,object>>(line);
        var msg=(Dictionary<string,object>)ev["message"];
        string input=(string)msg["content"];
        if((string)ev["event"]!="user" || input.Contains("潮汐钟") || Encoding.UTF8.GetByteCount(input)>1024 || Console.ReadLine()!=null)return 5;
        if(model=="test-no-hook") {
            Emit(new { @event="result",result=new {status="SUCCESS",conversation_id=id,response="This response has no receipt."} });
            return 0;
        }
        int count,again;
        string text=Inject(id,input,fresh?"SessionStart":"PreInvocation",out count);
        if(Inject(id,input,"PreInvocation",out again)!="" || again!=0 || !text.Contains("潮汐钟"))return 6;
        if(model=="test-truncated" || model=="test-context-missing") {
            Emit(new { @event="result",result=new {status="SUCCESS",conversation_id=id,
                response=model=="test-truncated"?"<truncated 78525 bytes>":"POD_CONTEXT_MISSING"} });
            return 0;
        }
        string file=Path.Combine(root,"runs.jsonl");
        int round=File.Exists(file)?File.ReadAllLines(file).Length+1:1;
        File.AppendAllText(file,json.Serialize(new {id=id,fresh=fresh,model=model,rules=text.Contains("独立的中文互动小说写手"),
            first=text.Contains("必须以第一人称有限视角创作正文"),
            third=text.Contains("必须以第三人称有限视角创作正文"),
            actions=text.Contains("RECORDER_OPTIONS") && text.Contains("严格按照以下格式输出行动选项模块"),
            second=text.Contains("必须以第二人称有限视角创作正文"),round=round, parts=count,
            bytes=Encoding.UTF8.GetByteCount(text), leakedTemplate=text.Contains("<%") || text.Contains("@@generate_before"),
            sha256=Convert.ToBase64String(System.Security.Cryptography.SHA256.Create().ComputeHash(Encoding.UTF8.GetBytes(text))),
            min1500=text.Contains("可见文字字符数要求：不少于1500"),min2111=text.Contains("可见文字字符数要求：不少于2111")})+"\n",new UTF8Encoding(false));
        if(File.Exists(Path.Combine(root,"hold")))Thread.Sleep(120000);
        var result="山谷回应第"+round+"声。";
        Emit(new { @event="step_update",step_update=new{step_type="thinking",text_delta="INTERNAL_NOT_STORED",conversation_id=id} });
        Emit(new { @event="step_update",step_update=new{step_type="agent_response",text_delta=result.Substring(0,3),conversation_id=id} });
        Thread.Sleep(140);
        Emit(new { @event="step_update",step_update=new{step_type="agent_response",text_delta=result.Substring(3),conversation_id=id} });
        if(File.Exists(Path.Combine(root,"preview")))Thread.Sleep(2800);
        var body=round==1?"<b>访客入口。<br/>请在此登记。</b>\n\n"+result:result;
        var options=round==1 && text.Contains("严格按照以下格式输出行动选项模块")
            ? "<options>\n1. 旅人抬头看钟。\n2. 旅人走向灯塔。\n3. 旅人询问守卫。\n4. 旅人查看地图。\n</options>" : "";
        Emit(new { @event="result",result=new {status="SUCCESS",conversation_id=id,response="<gametxt>"+body+"</gametxt>"+options+"<summary>"+result+"</summary>",usage=new{total_tokens=411}} });
        return 0;
    }
}
