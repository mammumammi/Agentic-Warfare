#include <stdio.h>
#include <stdlib.h>
#include <conio.h>
#include <string.h>

FILE *inter,*input,*optab,*symtab;
char code[20],value[20];
char opcode[20],operand[20],label[20];
int locctr,start,len;


int main(){
    FILE *lengthFile;

    input = fopen("input.txt","r");
    optab = fopen("optab.txt","r");
    symtab = fopen("symtab.txt","w");
    inter = fopen("inter.txt","w");

    if (input == NULL || optab == NULL){
        printf("FIle not exists\n");
        return 1;
    }

    if (!readInstruction()){
        printf("File is empty\n");
        return 1;
    }

    if (strcmp(label,"START") == 0){
        locctr = strtol(opcode,NULL,16);
        start = locctr;
    }
    else{
        locctr = 0;
        start = 0;
    }

    


}