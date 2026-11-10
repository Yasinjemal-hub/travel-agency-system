const express=require("express")
const cors=require("cors")


const app=express()
app.use(express.json())
app.use(cors())


app.get("/api/v1/health", (req,res)=>{
    res.json({
        success: true,
        message:"connected"
    })
})

const PORT=5000

app.listen(PORT, ()=>{
    console.log("connected")
})