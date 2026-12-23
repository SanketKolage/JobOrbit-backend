// Extract explicit evidence only when a free text model is unavailable.
module.exports = function localParse(raw) {
  const lines=raw.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const email=raw.match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i)?.[0];
  const skills=["Python","SQL","Node.js","React","JavaScript","Java","TypeScript","C++","C#","MongoDB","Express","Django","FastAPI","AWS","Azure","Docker","Git","Linux","HTML","CSS","Kubernetes","PostgreSQL","Excel","Power BI","TensorFlow","PyTorch","RAG","LangChain","LLM","Go","Rust","PHP","Angular","Vue","Spring Boot","Figma","Tableau","Salesforce","Accounting","Marketing"];
  const text=" "+raw.toLowerCase().replace(/[^a-z0-9+#.]+/g," ").replace(/\.(?= |$)/g,"")+" ";
  const found=skills.filter(s=>text.includes(" "+s.toLowerCase()+" "));
  if (!email && !found.length) throw new Error("Insufficient readable content");
  const name=/^[\p{L}.' -]{2,60}$/u.test(lines[0]||"") && !/resume|curriculum vitae|developer|engineer|profile/i.test(lines[0]) ? lines[0]:"";
  return {name,email,skills:found,techStack:found,source:"local"};
};
