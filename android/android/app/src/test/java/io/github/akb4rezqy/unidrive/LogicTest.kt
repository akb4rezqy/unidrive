package io.github.akb4rezqy.unidrive

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LogicTest {
    @Test
    fun serverAddress() {
        assertEquals("https://drive.example.com/", Server.parse(" drive.example.com ").toString())
        assertEquals("https://drive.example.com:8443/", Server.parse("https://drive.example.com:8443/login?x=1").toString())
        assertEquals("http://192.168.1.10:5173/", Server.parse("http://192.168.1.10:5173").toString())
        for (host in listOf("10.0.0.1", "172.16.0.1", "172.31.255.254", "[fd12:3456::1]")) assertEquals("http://$host/", Server.parse("http://$host").toString())
        for (text in listOf("", "http://drive.example.com", "http://8.8.8.8", "http://172.32.0.1", "http://010.0.0.1", "http://10.1", "http://10.0.0.1@example.com", "ftp://10.0.0.1")) assertNull(text, Server.parse(text))
    }

    @Test
    fun downloadNames() {
        assertEquals("laporan é.pdf", fileNameFrom("attachment; filename=\"laporan _.pdf\"; filename*=UTF-8''laporan%20%C3%A9.pdf"))
        assertEquals("a+b.txt", fileNameFrom("attachment; filename=\"x\"; filename*=UTF-8''a+b.txt"))
        assertEquals("unidrive-download.zip", fileNameFrom("attachment; filename=\"unidrive-download.zip\""))
        assertNull(fileNameFrom(null))
    }
}
